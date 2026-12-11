package app.xmusic.player;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * JS ↔ PlaybackService 桥（安卓媒体通知基础层）。
 * JS 推 update（曲目/播放态/位置），通知与 MediaSession 的控制
 * 经 "action" 事件回 JS 执行。声音仍由 WebView 出，这里不解码。
 */
@CapacitorPlugin(name = "MediaPlayback")
public class MediaPlaybackPlugin extends Plugin {
    private boolean notifPermAsked = false;

    @Override
    public void load() {
        PlaybackService.setActionListener((action, seekTimeSec) -> {
            JSObject data = new JSObject();
            data.put("action", action);
            data.put("seekTime", seekTimeSec);
            notifyListeners("action", data);
        });
    }

    @PluginMethod
    public void update(PluginCall call) {
        boolean playing = Boolean.TRUE.equals(call.getBoolean("playing", false));
        String title = call.getString("title", "");
        Intent intent = new Intent(getContext(), PlaybackService.class)
            .setAction(PlaybackService.ACTION_UPDATE)
            .putExtra("title", title == null ? "" : title)
            .putExtra("artist", orEmpty(call.getString("artist", "")))
            .putExtra("album", orEmpty(call.getString("album", "")))
            .putExtra("coverUrl", orEmpty(call.getString("coverUrl", "")))
            .putExtra("playing", playing)
            .putExtra("positionMs", (long) (num(call.getDouble("position", 0.0)) * 1000))
            .putExtra("durationMs", (long) (num(call.getDouble("duration", 0.0)) * 1000));
        if (playing) askNotificationPermissionOnce();
        // 已在跑就直达实例更新：后台暂停/切歌时再 startForegroundService
        // 会撞 Android 12+ 后台启动限制；只有冷启动且正在播放才拉起服务
        // （暂停态不为了挂一张卡去启动前台服务）。
        if (!PlaybackService.applyUpdate(getContext(), intent) && playing) {
            try {
                ContextCompat.startForegroundService(getContext(), intent);
            } catch (Exception e) {
                // 后台启动被系统拒绝时静默降级：WebView MediaSession 仍在，
                // 回到前台的下一次 update 会再拉起。
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        PlaybackService.stopIfRunning();
        call.resolve();
    }

    /** Android 13+ 通知权限：首次播放时问一次，拒绝也不反复弹——
     *  前台服务仍保活，通知只在任务管理器里以低调形式出现。 */
    private void askNotificationPermissionOnce() {
        if (notifPermAsked || Build.VERSION.SDK_INT < 33) return;
        notifPermAsked = true;
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED && getActivity() != null) {
            ActivityCompat.requestPermissions(getActivity(),
                new String[]{Manifest.permission.POST_NOTIFICATIONS}, 3101);
        }
    }

    private static String orEmpty(String v) { return v == null ? "" : v; }
    private static double num(Double v) { return v == null ? 0 : v; }
}
