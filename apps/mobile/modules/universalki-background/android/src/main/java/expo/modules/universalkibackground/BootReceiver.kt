package expo.modules.universalkibackground

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Starts the connection again after the phone restarts, when the person turned on both "Keep
 * UniversalKi connected" and "Start when the phone starts", and after the app is updated, when the
 * first switch is on (an update stops the service).
 */
class BootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (!Background.isEnabled(context)) return
    when (intent.action) {
      Intent.ACTION_BOOT_COMPLETED -> if (Background.startsAtBoot(context)) Background.start(context)
      Intent.ACTION_MY_PACKAGE_REPLACED -> Background.start(context)
    }
  }
}
