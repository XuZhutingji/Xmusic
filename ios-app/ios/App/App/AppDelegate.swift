import UIKit
import Capacitor
import AVFoundation

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // 后台播放：音频会话设为 playback，锁屏/切后台继续出声
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
        try? AVAudioSession.sharedInstance().setActive(true)
        if let url = launchOptions?[.url] as? URL, url.scheme == "xmusic" {
            DynamicIslandPlugin.handleOpenNow()
        }
        // 兜底通道：系统未带 widgetURL/Link 深链、改以 Live Activity
        // userActivity 冷启动 App 时（activityType 字面量即
        // NSUserActivityTypeLiveActivity），同样落到播放页。
        if let activityInfo = launchOptions?[.userActivityDictionary] as? [AnyHashable: Any],
           activityInfo["UIApplicationLaunchOptionsUserActivityTypeKey"] as? String == "NSUserActivityTypeLiveActivity" {
            DynamicIslandPlugin.handleOpenNow()
        }
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        // 灵动岛/锁屏 Live Activity 点按深链 xmusic://now：回到 App 并落到播放页。
        // 转交 DynamicIslandPlugin 通知 JS（冷启动时暂存，JS 挂载后取走）。
        if url.scheme == "xmusic" {
            DynamicIslandPlugin.handleOpenNow()
            return true
        }
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        // 灵动岛/锁屏点按的兜底通道：系统以 Live Activity userActivity
        // 唤起 App（无 widgetURL 深链时）也落到播放页，不只回 App 首页。
        if userActivity.activityType == "NSUserActivityTypeLiveActivity" {
            DynamicIslandPlugin.handleOpenNow()
            return true
        }
        // Called when the app was launched with an activity, including Universal Links.
        // Feel free to add additional processing here, but if you want the App API to support
        // tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

}
