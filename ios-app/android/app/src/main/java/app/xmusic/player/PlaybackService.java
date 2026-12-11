package app.xmusic.player;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.IBinder;
import android.os.SystemClock;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Xmusic 3.1 安卓前台服务 / 媒体通知基础（clean-room 自行实现）。
 *
 * 背景：此前安卓只有 WebView 里的 navigator.mediaSession，切后台/锁屏后
 * 进程随时被系统回收、通知栏也没有媒体卡。这一层只做「保活 + 呈现 +
 * 转发控制」，不接管解码：声音仍由 WebView 的 <audio> 出，JS 经
 * MediaPlaybackPlugin 推状态进来，通知按钮/MediaSession 回调经
 * ActionListener 转回 JS 执行播放/暂停/切歌/seek。
 *
 * 只用 framework 的 android.media.session.MediaSession（API 21+），
 * 不引入 androidx.media 依赖——本地离线 maven 没有该包，且基础层够用。
 * 播放中 startForeground(mediaPlayback)；暂停时 detach 保留通知卡
 * （可划掉，划掉即停服务）；无曲目/点停止才真正 stopSelf。
 */
public class PlaybackService extends Service {
    public static final String ACTION_UPDATE = "app.xmusic.player.action.UPDATE";
    public static final String ACTION_PLAY = "app.xmusic.player.action.PLAY";
    public static final String ACTION_PAUSE = "app.xmusic.player.action.PAUSE";
    public static final String ACTION_NEXT = "app.xmusic.player.action.NEXT";
    public static final String ACTION_PREV = "app.xmusic.player.action.PREV";
    public static final String ACTION_STOP = "app.xmusic.player.action.STOP";

    private static final String CHANNEL_ID = "xmusic.playback";
    private static final int NOTIF_ID = 3101;

    /** 通知/MediaSession 控制转发给 JS 的出口，由插件注册。 */
    public interface ActionListener {
        void onAction(String action, double seekTimeSec);
    }

    private static volatile ActionListener listener;
    private static volatile PlaybackService instance;

    public static void setActionListener(ActionListener l) { listener = l; }
    public static boolean isRunning() { return instance != null; }

    /** 服务已在跑时插件直接调这里更新，避免后台再 startForegroundService
     *  撞 Android 12+ 的后台启动前台服务限制。返回是否已处理。 */
    public static void stopIfRunning() {
        PlaybackService s = instance;
        if (s != null) s.stopPlayback();
    }

    public static boolean applyUpdate(Context ctx, Intent intent) {
        PlaybackService s = instance;
        if (s == null) return false;
        s.handleUpdate(intent);
        return true;
    }

    private MediaSession session;
    private String title = "";
    private String artist = "";
    private String album = "";
    private String coverUrl = "";
    private boolean playing = false;
    private long positionMs = 0;
    private long durationMs = 0;
    private Bitmap coverBitmap;
    private String coverBitmapFor = "";
    private boolean foreground = false;

    @Override
    public IBinder onBind(Intent intent) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        createChannel();
        session = new MediaSession(this, "XmusicPlayback");
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { dispatch(ACTION_PLAY); }
            @Override public void onPause() { dispatch(ACTION_PAUSE); }
            @Override public void onSkipToNext() { dispatch(ACTION_NEXT); }
            @Override public void onSkipToPrevious() { dispatch(ACTION_PREV); }
            @Override public void onSeekTo(long pos) {
                positionMs = pos;
                publish();
                ActionListener l = listener;
                if (l != null) l.onAction("seek", pos / 1000.0);
            }
            @Override public void onStop() { dispatch(ACTION_STOP); }
        });
        session.setActive(true);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || intent.getAction() == null) {
            // 系统重启服务但没带状态：没有曲目就别占着前台
            if (title.isEmpty()) { stopSelf(); return START_NOT_STICKY; }
            publish();
            return START_STICKY;
        }
        String action = intent.getAction();
        if (ACTION_UPDATE.equals(action)) {
            handleUpdate(intent);
        } else {
            dispatch(action);
        }
        return START_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // 划掉最近任务：暂停中就收摊，播放中靠前台服务继续（媒体 App 惯例）
        if (!playing) stopPlayback();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        if (session != null) { session.setActive(false); session.release(); session = null; }
        if (instance == this) instance = null;
        super.onDestroy();
    }

    private void handleUpdate(Intent intent) {
        title = str(intent, "title");
        artist = str(intent, "artist");
        album = str(intent, "album");
        String newCover = str(intent, "coverUrl");
        playing = intent.getBooleanExtra("playing", false);
        positionMs = Math.max(0, intent.getLongExtra("positionMs", 0));
        durationMs = Math.max(0, intent.getLongExtra("durationMs", 0));
        if (title.isEmpty()) { stopPlayback(); return; }
        if (!newCover.equals(coverUrl)) {
            coverUrl = newCover;
            fetchCover(newCover);
        }
        publish();
    }

    /** 通知按钮 / MediaSession 控制：先乐观更新本地状态让卡面立刻响应，
     *  再转发 JS 真正执行；JS 随后推回的 update 会校准。 */
    private void dispatch(String action) {
        if (ACTION_STOP.equals(action)) {
            ActionListener l = listener;
            if (l != null) l.onAction("stop", 0);
            stopPlayback();
            return;
        }
        String jsAction;
        if (ACTION_PLAY.equals(action)) { playing = true; jsAction = "play"; }
        else if (ACTION_PAUSE.equals(action)) { playing = false; jsAction = "pause"; }
        else if (ACTION_NEXT.equals(action)) { playing = true; jsAction = "next"; }
        else if (ACTION_PREV.equals(action)) { playing = true; jsAction = "prev"; }
        else return;
        // 服务本身已启动时 startForeground 不受后台启动限制：
        // 锁屏点播放先把自己提回前台保活，不等 JS 那一轮 update。
        publish();
        ActionListener l = listener;
        if (l != null) l.onAction(jsAction, 0);
    }

    private void stopPlayback() {
        playing = false;
        foreground = false;
        stopForeground(true);
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(NOTIF_ID);
        stopSelf();
    }

    private void publish() {
        if (session == null || title.isEmpty()) return;
        MediaMetadata.Builder meta = new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
            .putString(MediaMetadata.METADATA_KEY_ALBUM, album)
            .putLong(MediaMetadata.METADATA_KEY_DURATION, durationMs);
        if (coverBitmap != null && coverUrl.equals(coverBitmapFor)) {
            meta.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, coverBitmap);
            meta.putBitmap(MediaMetadata.METADATA_KEY_ART, coverBitmap);
        }
        session.setMetadata(meta.build());
        long actions = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE
            | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_SKIP_TO_NEXT
            | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_SEEK_TO
            | PlaybackState.ACTION_STOP;
        session.setPlaybackState(new PlaybackState.Builder()
            .setActions(actions)
            .setState(playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                positionMs, playing ? 1.0f : 0f, SystemClock.elapsedRealtime())
            .build());

        Notification notif = buildNotification();
        if (playing) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIF_ID, notif);
            }
            foreground = true;
        } else if (foreground) {
            // 暂停：退出前台但保留通知卡（detach），用户可划掉或点播放续上
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_DETACH);
            } else {
                stopForeground(false);
            }
            foreground = false;
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(NOTIF_ID, notif);
        } else {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(NOTIF_ID, notif);
        }
    }

    private Notification buildNotification() {
        Intent open = new Intent(this, MainActivity.class)
            .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentPi = PendingIntent.getActivity(this, 0, open, piFlags());
        Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(this, CHANNEL_ID)
            : new Notification.Builder(this);
        b.setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(title)
            .setContentText(artist.isEmpty() ? album : artist)
            .setSubText(album.isEmpty() ? null : album)
            .setContentIntent(contentPi)
            .setDeleteIntent(servicePi(ACTION_STOP, 4))
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOngoing(playing)
            .setShowWhen(false)
            .addAction(android.R.drawable.ic_media_previous, "上一首", servicePi(ACTION_PREV, 1))
            .addAction(playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                playing ? "暂停" : "播放",
                servicePi(playing ? ACTION_PAUSE : ACTION_PLAY, 2))
            .addAction(android.R.drawable.ic_media_next, "下一首", servicePi(ACTION_NEXT, 3))
            .setStyle(new Notification.MediaStyle()
                .setMediaSession(session.getSessionToken())
                .setShowActionsInCompactView(0, 1, 2));
        if (coverBitmap != null && coverUrl.equals(coverBitmapFor)) {
            b.setLargeIcon(coverBitmap);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            b.setColorized(false);
        }
        return b.build();
    }

    private PendingIntent servicePi(String action, int requestCode) {
        Intent i = new Intent(this, PlaybackService.class).setAction(action);
        return PendingIntent.getService(this, requestCode, i, piFlags());
    }

    private static int piFlags() {
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        return flags;
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel ch = new NotificationChannel(
            CHANNEL_ID, "播放", NotificationManager.IMPORTANCE_LOW);
        ch.setDescription("正在播放的歌曲与播放控制");
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
    }

    /** 封面大图异步取回（只缓存当前一首）；失败就无图，不阻塞通知。 */
    private void fetchCover(final String url) {
        if (url == null || url.isEmpty()) { coverBitmap = null; coverBitmapFor = ""; return; }
        new Thread(() -> {
            Bitmap bmp = null;
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setConnectTimeout(6000);
                conn.setReadTimeout(6000);
                try (InputStream in = conn.getInputStream()) {
                    bmp = BitmapFactory.decodeStream(in);
                }
            } catch (Exception ignored) {
                // 封面取不到不影响播放与通知控制
            } finally {
                if (conn != null) conn.disconnect();
            }
            if (bmp != null && url.equals(coverUrl)) {
                coverBitmap = bmp;
                coverBitmapFor = url;
                publish();
            }
        }, "xmusic-cover").start();
    }

    private static String str(Intent intent, String key) {
        String v = intent.getStringExtra(key);
        return v == null ? "" : v;
    }
}
