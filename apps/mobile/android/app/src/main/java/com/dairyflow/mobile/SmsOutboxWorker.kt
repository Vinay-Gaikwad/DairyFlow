package com.dairyflow.mobile

import android.Manifest
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.telephony.SmsManager
import android.telephony.SubscriptionManager
import android.util.Log
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

class SmsOutboxWorker(context: Context, parameters: WorkerParameters) : Worker(context, parameters) {
  override fun doWork(): Result {
    val source = SmsVault.read(applicationContext) ?: return Result.success()
    try {
      val credentials = JSONObject(source)
      if (applicationContext.checkSelfPermission(Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
        return Result.success()
      }
      val result = apiRequest(credentials, "rest/v1/rpc/claim_dairy_sms_for_device", JSONObject()
        .put("p_token", credentials.getString("deviceToken"))
        .put("p_limit", 10))
      val messages = JSONArray(result)
      for (index in 0 until messages.length()) {
        val row = messages.getJSONObject(index)
        val id = row.getString("id")
        try {
          sendText(row.getString("recipient_phone"), row.getString("message"), id)
          complete(credentials, id, true, null)
        } catch (error: Exception) {
          complete(credentials, id, false, error.message ?: "Android could not send this SMS")
        }
      }
    } catch (error: Exception) {
      Log.w("GayatriSms", "SMS queue polling failed", error)
    } finally {
      if (inputData.getBoolean("continue_chain", false) && SmsVault.read(applicationContext) != null) {
        SmsWorkScheduler.enqueueNext(applicationContext)
      }
    }
    return Result.success()
  }

  private fun sendText(phone: String, message: String, queueId: String) {
    if (applicationContext.checkSelfPermission(Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
      throw SecurityException("SMS permission is not enabled")
    }
    val subscriptionId = SubscriptionManager.getDefaultSmsSubscriptionId()
    val smsManager = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && subscriptionId >= 0) {
      applicationContext.getSystemService(SmsManager::class.java).createForSubscriptionId(subscriptionId)
    } else {
      @Suppress("DEPRECATION")
      SmsManager.getDefault()
    }
    val parts = smsManager.divideMessage(message)
    val callbacks = ArrayList<PendingIntent>(parts.size)
    parts.indices.forEach { index ->
      val intent = Intent(applicationContext, SmsSentReceiver::class.java)
        .setAction("com.dairyflow.mobile.SMS_SENT.$queueId.$index")
        .putExtra(SmsSentReceiver.EXTRA_QUEUE_ID, queueId)
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
      callbacks.add(PendingIntent.getBroadcast(applicationContext, (queueId.hashCode() * 31) + index, intent, flags))
    }
    if (parts.size > 1) {
      smsManager.sendMultipartTextMessage(phone, null, parts, callbacks, null)
    } else {
      smsManager.sendTextMessage(phone, null, message, callbacks.firstOrNull(), null)
    }
  }

  companion object {
    fun completeFromCallback(context: Context, queueId: String, success: Boolean, error: String?) {
      val raw = SmsVault.read(context) ?: return
      Thread {
        try { complete(JSONObject(raw), queueId, success, error) }
        catch (reason: Exception) { Log.w("GayatriSms", "Could not record SMS carrier result", reason) }
      }.start()
    }

    private fun complete(credentials: JSONObject, queueId: String, success: Boolean, failure: String?) {
      val body = JSONObject()
        .put("p_token", credentials.getString("deviceToken"))
        .put("p_id", queueId)
        .put("p_success", success)
      if (!success) body.put("p_error", failure ?: "Carrier send failure")
      request(credentials, "rest/v1/rpc/complete_dairy_sms_for_device", body)
    }

    private fun apiRequest(credentials: JSONObject, path: String, body: JSONObject): String = request(credentials, path, body)

    private fun request(credentials: JSONObject, path: String, body: JSONObject): String {
      val endpoint = credentials.getString("url").trimEnd('/') + "/" + path
      val connection = (URL(endpoint).openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"
        connectTimeout = 15_000
        readTimeout = 20_000
        doOutput = true
        setRequestProperty("apikey", credentials.getString("anonKey"))
        setRequestProperty("Authorization", "Bearer ${credentials.getString("anonKey")}")
        setRequestProperty("Content-Type", "application/json")
        setRequestProperty("Accept", "application/json")
      }
      try {
        connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
        val status = connection.responseCode
        val stream = if (status in 200..299) connection.inputStream else connection.errorStream
        val response = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
        if (status !in 200..299) throw IOException("Supabase returned HTTP $status: ${response.take(200)}")
        return response
      } finally { connection.disconnect() }
    }
  }
}
