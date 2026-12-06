package expo.modules.universalkibackground

import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener

/**
 * Keeps UniversalKi's JavaScript, and with it the app's own connection to the PC, running while
 * the app is closed. React Native pauses JavaScript timers in the background unless a headless
 * task runs, so this runs one that never finishes until the switch is turned off.
 *
 * Unlike React Native's HeadlessJsTaskService, it holds no wake lock: the phone may sleep, and the
 * PC's messages wake it. A permanent wake lock would keep the processor on all day.
 */
class ConnectionService : Service(), HeadlessJsTaskEventListener {
  private var taskId: Int? = null
  private var taskContext: HeadlessJsTaskContext? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    Background.channels(this)
    val notification = Background.statusNotification(this)
    if (Build.VERSION.SDK_INT >= 29) {
      startForeground(
        Background.STATUS_ID,
        notification,
        ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
      )
    } else {
      startForeground(Background.STATUS_ID, notification)
    }
    Background.serviceRunning = true
    if (!Background.isEnabled(this)) {
      stopSelf()
      return START_NOT_STICKY
    }
    UiThreadUtil.runOnUiThread { startTaskOnce() }
    // Android restarts the service after it had to stop it, and the task starts again.
    return START_STICKY
  }

  private fun startTaskOnce() {
    if (taskId != null) return
    val host = (application as? ReactApplication)?.reactHost ?: return
    val context = host.currentReactContext
    if (context != null) {
      startTask(context)
      return
    }
    // After a restart of the phone or the app, no JavaScript is running yet: start it.
    host.addReactInstanceEventListener(
      object : ReactInstanceEventListener {
        override fun onReactContextInitialized(context: ReactContext) {
          host.removeReactInstanceEventListener(this)
          UiThreadUtil.runOnUiThread { startTask(context) }
        }
      }
    )
    host.start()
  }

  private fun startTask(context: ReactContext) {
    if (taskId != null) return
    val headless = HeadlessJsTaskContext.getInstance(context)
    headless.addTaskEventListener(this)
    taskContext = headless
    // No timeout, and allowed while the app is on screen: the switch is turned on from inside it.
    taskId = headless.startTask(HeadlessJsTaskConfig(Background.TASK, Arguments.createMap(), 0, true))
  }

  override fun onHeadlessJsTaskStart(taskId: Int) = Unit

  override fun onHeadlessJsTaskFinish(taskId: Int) {
    if (taskId != this.taskId) return
    this.taskId = null
    // The task only ends when the switch is turned off; otherwise it is started again.
    if (Background.isEnabled(this)) UiThreadUtil.runOnUiThread { startTaskOnce() } else stopSelf()
  }

  override fun onDestroy() {
    Background.serviceRunning = false
    val id = taskId
    taskId = null
    taskContext?.let { context ->
      context.removeTaskEventListener(this)
      if (id != null && context.isTaskRunning(id)) context.finishTask(id)
    }
    taskContext = null
    super.onDestroy()
  }
}
