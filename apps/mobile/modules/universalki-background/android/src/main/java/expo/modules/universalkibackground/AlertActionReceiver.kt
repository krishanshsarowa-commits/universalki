package expo.modules.universalkibackground

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** A button on an alert was pressed (after the unlock it asked for, if any). */
class AlertActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val key = intent.getStringExtra(Background.EXTRA_KEY) ?: return
    val action = intent.getStringExtra(Background.EXTRA_ACTION) ?: return
    Background.deliver(context, key, action)
  }
}
