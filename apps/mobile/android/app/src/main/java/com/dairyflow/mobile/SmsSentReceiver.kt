package com.dairyflow.mobile

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class SmsSentReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val queueId = intent.getStringExtra(EXTRA_QUEUE_ID) ?: return
    if (resultCode == Activity.RESULT_OK) return
    SmsOutboxWorker.completeFromCallback(context, queueId, false, "Carrier returned SMS send result $resultCode")
  }

  companion object {
    const val EXTRA_QUEUE_ID = "sms_queue_id"
  }
}
