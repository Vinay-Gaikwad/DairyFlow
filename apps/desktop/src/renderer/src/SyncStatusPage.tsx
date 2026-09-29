import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Check, CircleHelp, LoaderCircle, RefreshCw, RotateCw } from 'lucide-react';
import type { DairySession } from '@dairyflow/shared';
import type { LocalSyncIssue, LocalSyncStatus } from '@dairyflow/database';
import { formatInr } from '@dairyflow/utils';
import { syncLocalOutbox } from './sync-outbox.js';
import { supabase } from './supabase.js';
import { useNetworkStatus } from './useNetworkStatus.js';

export function SyncStatusPage({ session }: { session: DairySession }) {
  const [status, setStatus] = useState<LocalSyncStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const online = useNetworkStatus();

  const refreshStatus = useCallback(async () => {
    try {
      const value = await window.dairyFlow.local.getSyncStatus(100);
      setStatus(value);
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Local sync status could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
    const timer = window.setInterval(() => void refreshStatus(), 15_000);
    return () => window.clearInterval(timer);
  }, [refreshStatus]);

  const syncNow = async () => {
    setMessage(null);
    setError(null);
    if (!online) {
      setMessage('This device is offline. Queued collections remain saved here and will sync when connectivity returns.');
      return;
    }
    if (!supabase) {
      setError('Supabase is not configured. Add the client environment values before syncing.');
      return;
    }
    setSyncing(true);
    try {
      const result = await syncLocalOutbox(supabase);
      const processed = result.synced + result.conflicts + result.retrying;
      setMessage(processed === 0
        ? 'No due records were waiting for this sync batch.'
        : `${result.synced} synced · ${result.conflicts} need review · ${result.retrying} will retry automatically.`);
      await refreshStatus();
    } catch {
      setError('Sync could not complete. Queued collections remain saved and will retry automatically.');
      await refreshStatus();
    } finally {
      setSyncing(false);
    }
  };

  const retryIssue = async (issue: LocalSyncIssue) => {
    setRetryingId(issue.operationId);
    setError(null);
    setMessage(null);
    try {
      await window.dairyFlow.outbox.scheduleRetry(
        issue.operationId,
        'USER_RETRY',
        'Retry requested from Sync Status',
        new Date().toISOString(),
      );
      if (online && supabase) {
        const result = await syncLocalOutbox(supabase);
        setMessage(`${result.synced} synced · ${result.conflicts} still need review · ${result.retrying} will retry automatically.`);
      } else if (!supabase) {
        setMessage('Retry queued on this device. Sync also requires the Supabase client configuration.');
      } else {
        setMessage('Retry queued on this device. It will sync when connectivity returns.');
      }
      await refreshStatus();
    } catch {
      setError('The collection could not be queued for retry. Refresh the page and try again.');
    } finally {
      setRetryingId(null);
    }
  };

  const pendingTotal = (status?.pendingCount ?? 0) + (status?.syncingCount ?? 0) + (status?.retryCount ?? 0);
  const lastSynced = status?.lastSyncedAt
    ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: session.dairyTimezone ?? 'Asia/Kolkata' }).format(new Date(status.lastSyncedAt))
    : 'No successful sync yet';

  return (
    <section className="module-page sync-status-page">
      <div className="collection-page-heading">
        <div><div className="eyebrow">OFFLINE &amp; SYNC</div><h1>Sync status</h1><p>Collection records are stored on this device before they are sent to {session.dairyName}.</p></div>
        <button className="primary-button sync-now-button" onClick={() => void syncNow()} disabled={syncing || !online}>
          {syncing ? <LoaderCircle className="spin" size={15} /> : <RefreshCw size={15} />}
          {syncing ? 'Syncing batch…' : online ? 'Sync now' : 'Offline'}
        </button>
      </div>

      <div className={`sync-connectivity ${online ? 'connected' : 'disconnected'}`} role="status">
        <span className={online ? 'online-dot' : 'offline-dot'} />
        <div><strong>{online ? 'Network available' : 'Working offline'}</strong><small>{online ? 'Pending collections sync automatically in bounded batches.' : 'New collections continue to save locally; sync resumes when online.'}</small></div>
        <button className="refresh-button" onClick={() => void refreshStatus()} disabled={loading}><RefreshCw size={14} /> Refresh status</button>
      </div>

      {error && <div className="inline-error sync-feedback" role="alert"><AlertCircle size={15} />{error}</div>}
      {message && <div className="module-info sync-feedback" role="status"><Check size={15} />{message}</div>}

      {loading && !status ? <div className="collection-loading"><LoaderCircle className="spin" size={19} /> Loading local sync status…</div> : status && <>
        <div className="sync-metric-grid" aria-label="Local sync counts">
          <SyncMetric label="Waiting to sync" value={status.pendingCount} detail="Saved locally" tone="blue" />
          <SyncMetric label="In progress" value={status.syncingCount} detail="Being sent now" tone="violet" />
          <SyncMetric label="Retry scheduled" value={status.retryCount} detail="Will retry automatically" tone="amber" />
          <SyncMetric label="Needs review" value={status.conflictCount} detail="Server rejected the entry" tone="red" />
          <SyncMetric label="Synced" value={status.syncedCount} detail="Acknowledged by server" tone="green" />
        </div>

        <section className="panel sync-overview-panel">
          <div className="panel-heading"><div><h2>Queue overview</h2><p>{pendingTotal} collection(s) are not fully synchronized.</p></div><span className={`status-pill ${status.conflictCount ? 'bad' : pendingTotal ? 'pending' : 'good'}`}>{status.conflictCount ? 'Attention needed' : pendingTotal ? 'Sync pending' : 'All caught up'}</span></div>
          <div className="sync-last-success"><span className="metric-icon green"><Check size={16} /></span><div><span>Last successful sync</span><strong>{lastSynced}</strong></div></div>
        </section>

        <section className="panel sync-conflicts-panel">
          <div className="panel-heading"><div><h2>Collections needing review</h2><p>These entries remain on this device until a retry succeeds.</p></div><span className={`status-pill ${status.conflictCount ? 'bad' : 'good'}`}>{status.conflictCount}</span></div>
          {status.conflicts.length ? <div className="sync-issue-list">{status.conflicts.map((issue) => <article className="sync-issue" key={issue.operationId}>
            <span className="sync-issue-icon"><CircleHelp size={17} /></span>
            <div className="sync-issue-main"><div className="sync-issue-title"><strong>{issue.customerCode} · {issue.customerName}</strong><span>{issue.receiptNumber}</span></div><p>{issue.message || 'The server needs this collection checked before it can sync.'}</p><small>{issue.errorCode || 'SYNC_CONFLICT'} · {issue.attemptCount} attempt(s) · Net {formatInr(issue.netAmount)}</small></div>
            <button className="secondary-button sync-retry-button" onClick={() => void retryIssue(issue)} disabled={retryingId !== null}><RotateCw className={retryingId === issue.operationId ? 'spin' : ''} size={14} />{retryingId === issue.operationId ? 'Retrying…' : 'Retry now'}</button>
          </article>)}</div> : <div className="empty-state"><span className="empty-icon"><Check size={19} /></span><strong>No collections need review</strong><p>Permanent sync conflicts will appear here with the server reason and a retry action.</p></div>}
          {status.conflictCount > status.conflicts.length && <p className="sync-list-cap">Showing the latest {status.conflicts.length} of {status.conflictCount} conflicts.</p>}
        </section>
      </>}
    </section>
  );
}

function SyncMetric({ label, value, detail, tone }: { label: string; value: number; detail: string; tone: string }) {
  return <article className="metric-card sync-metric-card"><div className="metric-top"><span>{label}</span><span className={`metric-icon ${tone}`}><RefreshCw size={15} /></span></div><strong className="metric-value">{value.toLocaleString('en-IN')}</strong><span className="metric-caption">{detail}</span></article>;
}
