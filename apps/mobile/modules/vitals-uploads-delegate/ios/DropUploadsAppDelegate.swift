import ExpoModulesCore

/// iOS wakes the app with background upload events through the app delegate. Nitro has no app-delegate
/// hook, so this Expo subscriber passes them to VitalsTailnet's uploader (`VitalsBackgroundUploads`). It
/// goes through the Objective-C runtime because that pod builds Swift with C++ interop and can't be imported here.
public class DropUploadsAppDelegate: ExpoAppDelegateSubscriber {
  public func application(_ application: UIApplication, handleEventsForBackgroundURLSession identifier: String, completionHandler: @escaping () -> Void) {
    let handle = NSSelectorFromString("handleEvents:completion:")
    guard let entry = NSClassFromString("VitalsBackgroundUploads"), (entry as AnyObject).responds(to: handle) else { return completionHandler() }
    let completion: @convention(block) () -> Void = completionHandler
    _ = (entry as AnyObject).perform(handle, with: identifier, with: completion)
  }
}
