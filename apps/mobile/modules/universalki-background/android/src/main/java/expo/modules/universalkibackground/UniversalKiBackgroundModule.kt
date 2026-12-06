package expo.modules.universalkibackground

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** What the app's JavaScript asks of the background connection and its alerts. */
class UniversalKiBackgroundModule : Module() {
  private val context
    get() = appContext.reactContext ?: throw IllegalStateException("No React context")

  override fun definition() = ModuleDefinition {
    Name("UniversalKiBackground")

    Events("onAlertAction")

    OnStartObserving {
      Background.listener = { key, action ->
        sendEvent("onAlertAction", mapOf("key" to key, "action" to action))
      }
    }

    OnStopObserving { Background.listener = null }

    Function("getState") {
      mapOf(
        "enabled" to Background.isEnabled(context),
        "startAtBoot" to Background.startsAtBoot(context),
        "running" to Background.serviceRunning,
        "ignoringBatteryOptimizations" to Background.ignoringBatteryOptimizations(context),
        "notificationsAllowed" to Background.notificationsAllowed(context),
      )
    }

    Function("setEnabled") { enabled: Boolean -> Background.setEnabled(context, enabled) }

    Function("setStartAtBoot") { enabled: Boolean -> Background.setStartAtBoot(context, enabled) }

    /** Android's own question: let UniversalKi run in the background without battery limits. */
    Function("requestIgnoreBatteryOptimizations") {
      try {
        context.startActivity(
          Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS)
            .setData(Uri.parse("package:${context.packageName}"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        )
        true
      } catch (_: ActivityNotFoundException) {
        false
      }
    }

    Function("updateStatus") { title: String, text: String ->
      Background.updateStatus(context, title, text)
    }

    Function("showAlert") {
        key: String,
        title: String,
        text: String,
        sub: String?,
        buttons: List<Map<String, Any?>>,
        link: String?,
        at: Double
      ->
      Background.channels(context)
      Background.showAlert(
        context,
        key,
        title,
        text,
        sub,
        buttons.map {
          AlertButton(
            id = it["id"] as? String ?: "open",
            label = it["label"] as? String ?: "Open",
            needsUnlock = it["needsUnlock"] as? Boolean ?: true,
          )
        },
        link,
        at.toLong(),
      )
    }

    Function("showDone") { key: String, title: String, text: String ->
      Background.showDone(context, key, title, text)
    }

    Function("cancelAlert") { key: String -> Background.cancelAlert(context, key) }

    /** Button presses made while no JavaScript listened, oldest first. */
    Function("takePendingActions") {
      Background.takePendingActions().map { (key, action) -> mapOf("key" to key, "action" to action) }
    }
  }
}
