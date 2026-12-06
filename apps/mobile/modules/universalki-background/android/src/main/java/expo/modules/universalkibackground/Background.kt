package expo.modules.universalkibackground

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.util.concurrent.ConcurrentLinkedQueue

/** One button on an alert. Saying yes needs the phone unlocked; saying no doesn't. */
data class AlertButton(val id: String, val label: String, val needsUnlock: Boolean)

/**
 * UniversalKi's alerts with the app closed: two switches, a foreground service that keeps the
 * app's own connection to the person's PC running, and one alert per decision waiting in the app.
 * Nothing here talks to a network; the app's JavaScript does that, over its usual connection.
 */
object Background {
  private const val STORE = "universalki.background"
  const val CONNECTION_CHANNEL = "universalki-connection"
  private const val LEGACY_WAITING_CHANNEL = "universalki-waiting"
  private const val WAITING_CHANNEL = "universalki-decisions"
  const val STATUS_ID = 4100
  const val TASK = "UniversalKiStayConnected"
  const val EXTRA_KEY = "key"
  const val EXTRA_ACTION = "action"
  private const val DONE_SHOWN_MS = 6_000L

  @Volatile var statusTitle: String = "UniversalKi"
  @Volatile var statusText: String = "Connecting to your PC"
  @Volatile var serviceRunning: Boolean = false

  /** Button presses JavaScript hasn't taken yet, oldest first. */
  val pendingActions = ConcurrentLinkedQueue<Pair<String, String>>()

  /** Set while the app's JavaScript listens, so a button press reaches it at once. */
  @Volatile var listener: ((String, String) -> Unit)? = null

  private fun prefs(context: Context) = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)

  fun isEnabled(context: Context) = prefs(context).getBoolean("enabled", false)

  fun startsAtBoot(context: Context) = prefs(context).getBoolean("startAtBoot", false)

  fun setEnabled(context: Context, enabled: Boolean) {
    prefs(context).edit().putBoolean("enabled", enabled).apply()
    if (enabled) start(context) else stop(context)
  }

  fun setStartAtBoot(context: Context, enabled: Boolean) {
    prefs(context).edit().putBoolean("startAtBoot", enabled).apply()
  }

  fun ignoringBatteryOptimizations(context: Context): Boolean {
    val power = context.getSystemService(PowerManager::class.java) ?: return false
    return power.isIgnoringBatteryOptimizations(context.packageName)
  }

  fun notificationsAllowed(context: Context) = manager(context).areNotificationsEnabled()

  fun start(context: Context) {
    ContextCompat.startForegroundService(context, Intent(context, ConnectionService::class.java))
  }

  fun stop(context: Context) {
    context.stopService(Intent(context, ConnectionService::class.java))
    manager(context).cancel(STATUS_ID)
  }

  private fun manager(context: Context) = context.getSystemService(NotificationManager::class.java)

  private fun waitingChannelId(context: Context): String {
    if (Build.VERSION.SDK_INT < 26) return WAITING_CHANNEL
    val legacy = manager(context).getNotificationChannel(LEGACY_WAITING_CHANNEL)
      ?: return WAITING_CHANNEL
    val customized = legacy.importance != NotificationManager.IMPORTANCE_HIGH ||
      legacy.shouldVibrate() || legacy.canBypassDnd() || !legacy.canShowBadge() ||
      (Build.VERSION.SDK_INT >= 29 && legacy.hasUserSetImportance()) ||
      (Build.VERSION.SDK_INT >= 30 && legacy.hasUserSetSound())
    return if (customized) LEGACY_WAITING_CHANNEL else WAITING_CHANNEL
  }

  fun channels(context: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    val connection =
      NotificationChannel(CONNECTION_CHANNEL, "Connection", NotificationManager.IMPORTANCE_MIN)
        .apply {
          description = "Shown while UniversalKi stays connected to your PC. Silent."
          setShowBadge(false)
        }
    val notifications = manager(context)
    notifications.createNotificationChannel(connection)
    if (waitingChannelId(context) == WAITING_CHANNEL) {
      // Android keeps vibration settings fixed after a channel is first registered.
      val waiting =
        NotificationChannel(WAITING_CHANNEL, "Waiting for you", NotificationManager.IMPORTANCE_HIGH)
          .apply {
            description = "A decision is waiting for you: an approval, a question, a send."
            lockscreenVisibility = Notification.VISIBILITY_PRIVATE
            enableVibration(true)
          }
      notifications.createNotificationChannel(waiting)
      if (notifications.getNotificationChannel(LEGACY_WAITING_CHANNEL) != null) {
        notifications.deleteNotificationChannel(LEGACY_WAITING_CHANNEL)
      }
    }
  }

  /** Opens the app, or a page in it when the link is one of the app's own. */
  private fun open(context: Context, link: String?, requestCode: Int): PendingIntent? {
    val intent = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
    if (link != null) intent.setAction(Intent.ACTION_VIEW).setData(Uri.parse(link))
    intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    return PendingIntent.getActivity(
      context,
      requestCode,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }

  fun statusNotification(context: Context): Notification =
    NotificationCompat.Builder(context, CONNECTION_CHANNEL)
      .setSmallIcon(R.drawable.uki_notification)
      .setContentTitle(statusTitle)
      .setContentText(statusText)
      .setOngoing(true)
      .setSilent(true)
      .setShowWhen(false)
      .setPriority(NotificationCompat.PRIORITY_MIN)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .setContentIntent(open(context, null, STATUS_ID))
      .build()

  fun updateStatus(context: Context, title: String, text: String) {
    statusTitle = title
    statusText = text
    if (serviceRunning) post(context, STATUS_ID, statusNotification(context))
  }

  /** An alert's id: stable for its key, and never the status notification's. */
  fun alertId(key: String) = 10_000 + Math.floorMod(key.hashCode(), 1_000_000)

  private fun post(context: Context, id: Int, notification: Notification) {
    // Without the notification permission (Android 13+), posting is refused; nothing else breaks.
    try {
      manager(context).notify(id, notification)
    } catch (_: SecurityException) {
    }
  }

  private fun actionIntent(context: Context, key: String, action: String, index: Int) =
    PendingIntent.getBroadcast(
      context,
      alertId(key) * 8 + index,
      Intent(context, AlertActionReceiver::class.java)
        .putExtra(EXTRA_KEY, key)
        .putExtra(EXTRA_ACTION, action),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

  /**
   * A decision waiting for the person. The lock screen shows the title only; the details show
   * once the phone is unlocked. A button that says yes asks for the unlock first.
   */
  fun showAlert(
    context: Context,
    key: String,
    title: String,
    text: String,
    sub: String?,
    buttons: List<AlertButton>,
    link: String?,
    at: Long
  ) {
    val id = alertId(key)
    val tap = open(context, link, id)
    val actions = buttons.mapIndexed { index, button ->
      val intent =
        if (button.id == "open") open(context, link, id * 8 + index) else actionIntent(context, key, button.id, index)
      NotificationCompat.Action.Builder(0, button.label, intent)
        .setAuthenticationRequired(button.needsUnlock)
        .build()
    }
    val channelId = waitingChannelId(context)
    fun builder() =
      NotificationCompat.Builder(context, channelId)
        .setSmallIcon(R.drawable.uki_notification)
        .setContentTitle(title)
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setCategory(NotificationCompat.CATEGORY_REMINDER)
        .setAutoCancel(true)
        .setOnlyAlertOnce(true)
        .setContentIntent(tap)
        .apply {
          if (at > 0) setWhen(at).setShowWhen(true)
          actions.forEach { addAction(it) }
        }
    val lockScreen = builder().setContentText("Unlock to see the details").build()
    val details = if (sub.isNullOrBlank()) text else "$text\n$sub"
    val notification =
      builder()
        .setContentText(text)
        .setStyle(NotificationCompat.BigTextStyle().bigText(details))
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        .setPublicVersion(lockScreen)
        .setDefaults(Notification.DEFAULT_ALL)
        .build()
    post(context, id, notification)
  }

  /** While a button's answer travels to the PC: no buttons, so it can't be pressed twice. */
  fun showAnswering(context: Context, key: String) {
    post(
      context,
      alertId(key),
      NotificationCompat.Builder(context, waitingChannelId(context))
        .setSmallIcon(R.drawable.uki_notification)
        .setContentTitle("Answering…")
        .setSilent(true)
        .setOnlyAlertOnce(true)
        .build()
    )
  }

  /** What a decision did, shown for a few seconds where its alert was. */
  fun showDone(context: Context, key: String, title: String, text: String) {
    post(
      context,
      alertId(key),
      NotificationCompat.Builder(context, waitingChannelId(context))
        .setSmallIcon(R.drawable.uki_notification)
        .setContentTitle(title)
        .setContentText(text)
        .setSilent(true)
        .setAutoCancel(true)
        .setTimeoutAfter(DONE_SHOWN_MS)
        .setContentIntent(open(context, null, alertId(key)))
        .build()
    )
  }

  fun cancelAlert(context: Context, key: String) {
    manager(context).cancel(alertId(key))
  }

  /** A button was pressed: hand it to JavaScript now, or queue it and wake the app. */
  fun deliver(context: Context, key: String, action: String) {
    showAnswering(context, key)
    val current = listener
    if (current != null) {
      current(key, action)
    } else {
      pendingActions.add(key to action)
      if (isEnabled(context)) start(context)
    }
  }

  fun takePendingActions(): List<Pair<String, String>> {
    val taken = mutableListOf<Pair<String, String>>()
    while (true) taken.add(pendingActions.poll() ?: break)
    return taken
  }
}
