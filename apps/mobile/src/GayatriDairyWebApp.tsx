import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Linking, NativeModules, PermissionsAndroid, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import * as Print from 'expo-print';
import * as SecureStore from 'expo-secure-store';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview';
import gayatriFrontendAsset from '@dairyflow/gayatri-frontend/assets/gayatri.html';

const frontendOrigin = 'https://gayatri.local/';
const printBridge = `(() => {
  const report = (type, detail = {}) => {
    try { window.ReactNativeWebView?.postMessage(JSON.stringify({ type, ...detail })); } catch (_) {}
  };
  window.addEventListener('error', (event) => report('WEB_RUNTIME_ERROR', {
    message: event.message || 'JavaScript error', source: event.filename || '', line: event.lineno || 0
  }));
  window.addEventListener('unhandledrejection', (event) => report('WEB_RUNTIME_ERROR', {
    message: String(event.reason?.message || event.reason || 'Unhandled promise rejection')
  }));
  window.print = () => {
    if (window.ReactNativeWebView) {
      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'PRINT',
        html: document.documentElement.outerHTML
      }));
    }
  };
})(); true;`;

export function GayatriDairyWebApp() {
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [pageReady, setPageReady] = useState(false);
  const [webViewKey, setWebViewKey] = useState(0);
  const webViewRef = useRef<WebView>(null);
  const startupPermissionRequest = useRef<Promise<boolean> | null>(null);
  const startupTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  const restartWebView = useCallback(() => {
    if (startupTimeout.current) clearTimeout(startupTimeout.current);
    startupTimeout.current = null;
    setError('');
    setPageReady(false);
    setWebViewKey((current) => current + 1);
  }, []);

  useEffect(() => {
    if (!html || error) return;
    if (startupTimeout.current) clearTimeout(startupTimeout.current);
    startupTimeout.current = setTimeout(() => {
      setError('The app page loaded but did not finish starting. Check your connection and tap Reload.');
    }, 45_000);
    return () => {
      if (startupTimeout.current) clearTimeout(startupTimeout.current);
      startupTimeout.current = null;
    };
  }, [error, html, webViewKey]);

  const ensureStartupPermissions = useCallback(() => {
    if (Platform.OS !== 'android') return Promise.resolve(true);
    if (!startupPermissionRequest.current) {
      startupPermissionRequest.current = (async () => {
        const permission = PermissionsAndroid.PERMISSIONS.SEND_SMS;
        if (await PermissionsAndroid.check(permission)) return true;
        const requestMarker = 'gayatri_android_startup_permissions_v1';
        const alreadyRequested = await SecureStore.getItemAsync(requestMarker).catch(() => null);
        if (alreadyRequested === 'requested') return false;

        const status = await PermissionsAndroid.request(permission, {
          title: 'Allow SMS for Gayatri Dudh Sankalen',
          message: 'This permission lets the dairy send collection receipts to farmers from this phone, including when the app is closed.',
          buttonPositive: 'Allow SMS',
          buttonNegative: 'Not now',
        });
        await SecureStore.setItemAsync(requestMarker, 'requested').catch(() => {});
        return status === PermissionsAndroid.RESULTS.GRANTED;
      })();
    }
    return startupPermissionRequest.current;
  }, []);

  useEffect(() => {
    void ensureStartupPermissions().catch((reason) => {
      console.warn('Android startup permission request failed', reason);
    });
  }, [ensureStartupPermissions]);

  useEffect(() => {
    const state = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        webViewRef.current?.injectJavaScript("window.gayatriCloud?.refreshNow?.().catch(() => undefined); true;");
      }
    });
    return () => state.remove();
  }, []);

  const respondToWeb = useCallback((requestId: string, value: string | null, failure?: string) => {
    const detail = JSON.stringify({ requestId, value, error: failure });
    webViewRef.current?.injectJavaScript(`window.dispatchEvent(new CustomEvent('gayatri-native-response',{detail:${detail}})); true;`);
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const asset = Asset.fromModule(gayatriFrontendAsset);
        await asset.downloadAsync();
        if (!asset.localUri) throw new Error('The dairy frontend could not be loaded on this device.');
        const source = await new File(asset.localUri).text();
        if (active) setHtml(source);
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : 'The dairy frontend could not be loaded.');
      }
    })();
    return () => { active = false; };
  }, []);

  const handleMessage = useCallback(async (event: WebViewMessageEvent) => {
    try {
      const message = JSON.parse(event.nativeEvent.data) as {
        type?: string; html?: string; requestId?: string; key?: string; value?: string;
        url?: string; anonKey?: string; deviceToken?: string; message?: string; source?: string; line?: number;
      };
      if (message.type === 'WEB_APP_READY') {
        if (startupTimeout.current) clearTimeout(startupTimeout.current);
        startupTimeout.current = null;
        setPageReady(true);
        return;
      }
      if (message.type === 'WEB_RUNTIME_ERROR') {
        console.warn('Gayatri web app startup error', message.message, message.source, message.line);
        setError(`The app page encountered an error: ${message.message || 'Unknown startup error'}`);
        return;
      }
      if (message.type === 'PRINT' && typeof message.html === 'string') {
        await Print.printAsync({ html: message.html });
        return;
      }
      if (message.type?.startsWith('SECURE_STORAGE_') && message.requestId && message.key) {
        try {
          if (message.type === 'SECURE_STORAGE_GET') {
            respondToWeb(message.requestId, await SecureStore.getItemAsync(message.key));
          } else if (message.type === 'SECURE_STORAGE_SET' && message.value != null) {
            await SecureStore.setItemAsync(message.key, message.value);
            respondToWeb(message.requestId, null);
          } else if (message.type === 'SECURE_STORAGE_REMOVE') {
            await SecureStore.deleteItemAsync(message.key);
            respondToWeb(message.requestId, null);
          }
        } catch (reason) {
          respondToWeb(message.requestId, null, reason instanceof Error ? reason.message : 'Secure storage failed.');
        }
        return;
      }
      if (message.type === 'SMS_CONFIGURE') {
        if (Platform.OS !== 'android' || !NativeModules.GayatriSms) return;
        const granted = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.SEND_SMS)
          || await ensureStartupPermissions();
        if (!granted) {
          Alert.alert(
            'SMS permission is off',
            'Collection SMS will stay queued until SMS permission is enabled in Android settings. The phone will keep checking for permission and send queued receipts afterwards.',
            [
              { text: 'Later', style: 'cancel' },
              { text: 'Open settings', onPress: () => { void Linking.openSettings(); } },
            ],
          );
        }
        await NativeModules.GayatriSms.configure({
          url: message.url,
          anonKey: message.anonKey,
          deviceToken: message.deviceToken,
        });
        return;
      }
      if (message.type === 'SMS_POLL_NOW' && NativeModules.GayatriSms) {
        await NativeModules.GayatriSms.pollNow();
        return;
      }
      if (message.type === 'SMS_CLEAR' && NativeModules.GayatriSms) {
        await NativeModules.GayatriSms.clear();
      }
    } catch {
      Alert.alert('Android service unavailable', 'The requested dairy action could not be completed on this device.');
    }
  }, [ensureStartupPermissions, respondToWeb]);

  const allowNavigation = useCallback((request: WebViewNavigation) => {
    if (request.url === 'about:blank') return true;
    try {
      const target = new URL(request.url);
      return target.protocol === 'https:' && target.hostname === 'gayatri.local';
    } catch {
      return false;
    }
  }, []);

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'right', 'bottom', 'left']}>
      {error ? (
        <View style={styles.state}>
          <Text style={styles.errorTitle}>Gayatri Dudh Sankalen could not start</Text>
          <Text style={styles.stateText}>{error}</Text>
          <Pressable accessibilityRole="button" onPress={restartWebView} style={styles.reloadButton}>
            <Text style={styles.reloadButtonText}>Reload app</Text>
          </Pressable>
        </View>
      ) : html ? (
        <WebView
          key={webViewKey}
          ref={webViewRef}
          source={{ html, baseUrl: frontendOrigin }}
          // Let the synthetic HTTPS origin pass WebView's whitelist check;
          // allowNavigation below still limits pages to this exact host.
          originWhitelist={['https://*']}
          javaScriptEnabled
          domStorageEnabled
          allowFileAccess={false}
          allowFileAccessFromFileURLs={false}
          allowUniversalAccessFromFileURLs={false}
          mixedContentMode="never"
          thirdPartyCookiesEnabled={false}
          setSupportMultipleWindows={false}
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
          injectedJavaScriptBeforeContentLoaded={printBridge}
          injectedJavaScriptBeforeContentLoadedForMainFrameOnly
          onShouldStartLoadWithRequest={allowNavigation}
          onMessage={(event) => { void handleMessage(event); }}
          onError={(event) => setError(event.nativeEvent.description || 'The dairy page could not be opened.')}
          onHttpError={(event) => setError(`The dairy page returned HTTP ${event.nativeEvent.statusCode}.`)}
          onRenderProcessGone={(event) => setError(event.nativeEvent.didCrash
            ? 'Android stopped the dairy page unexpectedly.'
            : 'Android closed the dairy page to recover memory.')}
          style={styles.webview}
        />
      ) : (
        <View style={styles.state}>
          {error ? <Text style={styles.errorTitle}>Gayatri Dudh Sankalen could not start</Text> : <ActivityIndicator color="#008891" />}
          <Text style={styles.stateText}>{error || 'Opening your dairy workspace…'}</Text>
        </View>
      )}
      {html && !error && !pageReady ? (
        <View pointerEvents="none" style={styles.startupOverlay}>
          <ActivityIndicator color="#008891" size="large" />
          <Text style={styles.stateText}>Starting Gayatri Dudh Sankalen…</Text>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#1a5f7a' },
  webview: { flex: 1, backgroundColor: '#f3f4f6' },
  state: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 28, backgroundColor: '#f3f4f6' },
  stateText: { color: '#526171', fontSize: 14, lineHeight: 21, textAlign: 'center' },
  errorTitle: { color: '#1a5f7a', fontSize: 18, fontWeight: '700', textAlign: 'center' },
  startupOverlay: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: '#f3f4f6' },
  reloadButton: { minWidth: 180, alignItems: 'center', borderRadius: 10, backgroundColor: '#1a5f7a', paddingHorizontal: 22, paddingVertical: 13 },
  reloadButtonText: { color: '#fff', fontSize: 15, fontWeight: '700' },
});
