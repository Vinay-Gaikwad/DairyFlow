package com.dairyflow.mobile

import android.content.Context
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.uimanager.ViewManager
import androidx.work.ExistingWorkPolicy
import androidx.work.ExistingPeriodicWorkPolicy

class GayatriSmsModule(private val appContext: ReactApplicationContext) : ReactContextBaseJavaModule(appContext) {
  override fun getName() = "GayatriSms"

  @ReactMethod
  fun configure(input: ReadableMap, promise: Promise) {
    try {
      val configuration = org.json.JSONObject()
        .put("url", input.getString("url"))
        .put("anonKey", input.getString("anonKey"))
        .put("deviceToken", input.getString("deviceToken"))
      require(configuration.getString("url").startsWith("https://")) { "A secure Supabase endpoint is required." }
      require(configuration.getString("deviceToken").matches(Regex("[0-9a-f]{64}"))) { "A valid SMS device token is required." }
      SmsVault.save(appContext, configuration.toString())
      SmsWorkScheduler.enqueuePeriodic(appContext)
      SmsWorkScheduler.enqueue(appContext, 0, ExistingWorkPolicy.REPLACE)
      promise.resolve(null)
    } catch (error: Exception) {
      promise.reject("SMS_CONFIGURE_FAILED", error.message ?: "Could not start the SMS queue.", error)
    }
  }

  @ReactMethod
  fun pollNow(promise: Promise) {
    SmsWorkScheduler.enqueueImmediate(appContext)
    promise.resolve(null)
  }

  @ReactMethod
  fun clear(promise: Promise) {
    SmsVault.clear(appContext)
    SmsWorkScheduler.cancel(appContext)
    promise.resolve(null)
  }
}

class GayatriSmsPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext) = listOf(GayatriSmsModule(reactContext))
  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

internal object SmsWorkScheduler {
  private const val UNIQUE_WORK = "gayatri-dairy-sms-poller"
  private const val IMMEDIATE_WORK = "gayatri-dairy-sms-poll-now"
  private const val PERIODIC_WORK = "gayatri-dairy-sms-periodic-fallback"

  fun enqueue(context: Context, delayMillis: Long, policy: ExistingWorkPolicy) {
    val request = androidx.work.OneTimeWorkRequestBuilder<SmsOutboxWorker>()
      .setInputData(androidx.work.workDataOf("continue_chain" to true))
      .setConstraints(networkConstraints())
      .setInitialDelay(delayMillis, java.util.concurrent.TimeUnit.MILLISECONDS)
      .setBackoffCriteria(androidx.work.BackoffPolicy.LINEAR, 5, java.util.concurrent.TimeUnit.MINUTES)
      .build()
    androidx.work.WorkManager.getInstance(context).enqueueUniqueWork(UNIQUE_WORK, policy, request)
  }

  fun enqueueImmediate(context: Context) {
    val request = androidx.work.OneTimeWorkRequestBuilder<SmsOutboxWorker>()
      .setConstraints(networkConstraints())
      .setBackoffCriteria(androidx.work.BackoffPolicy.LINEAR, 5, java.util.concurrent.TimeUnit.MINUTES)
      .build()
    androidx.work.WorkManager.getInstance(context).enqueueUniqueWork(IMMEDIATE_WORK, ExistingWorkPolicy.REPLACE, request)
  }

  fun enqueuePeriodic(context: Context) {
    val request = androidx.work.PeriodicWorkRequestBuilder<SmsOutboxWorker>(15, java.util.concurrent.TimeUnit.MINUTES)
      .setConstraints(networkConstraints())
      .build()
    androidx.work.WorkManager.getInstance(context).enqueueUniquePeriodicWork(PERIODIC_WORK, ExistingPeriodicWorkPolicy.KEEP, request)
  }

  fun enqueueNext(context: Context) = enqueue(context, 5 * 60 * 1000L, ExistingWorkPolicy.APPEND_OR_REPLACE)

  private fun networkConstraints() = androidx.work.Constraints.Builder()
    .setRequiredNetworkType(androidx.work.NetworkType.CONNECTED)
    .build()

  fun cancel(context: Context) {
    androidx.work.WorkManager.getInstance(context).apply {
      cancelUniqueWork(UNIQUE_WORK)
      cancelUniqueWork(IMMEDIATE_WORK)
      // WorkManager exposes periodic jobs through the same unique-work cancel API.
      cancelUniqueWork(PERIODIC_WORK)
    }
  }
}
