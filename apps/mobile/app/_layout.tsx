import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Stack } from 'expo-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { initializeLocalDatabase } from '../src/local-database';

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } });

export default function RootLayout() {
  const [databaseState, setDatabaseState] = useState<{ ready: boolean; error: string | null }>({ ready: false, error: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void initializeLocalDatabase().then(
      () => { if (active) setDatabaseState({ ready: true, error: null }); },
      (error: unknown) => {
        if (active) setDatabaseState({ ready: false, error: error instanceof Error ? error.message : 'Unable to open secure local storage' });
      },
    );
    return () => { active = false; };
  }, [attempt]);

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <StatusBar style="dark" />
        {databaseState.ready ? <Stack screenOptions={{ headerShown: false }} /> : databaseState.error ? (
          <View style={styles.state}>
            <Text style={styles.title}>Secure local storage unavailable</Text>
            <Text style={styles.description}>{databaseState.error}</Text>
            <Text accessibilityRole="button" onPress={() => { setDatabaseState({ ready: false, error: null }); setAttempt((value) => value + 1); }} style={styles.retry}>Try again</Text>
          </View>
        ) : (
          <View style={styles.state}><ActivityIndicator color="#365cf5" /><Text style={styles.description}>Opening encrypted local storage…</Text></View>
        )}
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  state: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 12, backgroundColor: '#f6f8fb' },
  title: { color: '#17243c', fontSize: 18, fontWeight: '700', textAlign: 'center' },
  description: { color: '#758198', fontSize: 13, lineHeight: 20, textAlign: 'center' },
  retry: { color: '#365cf5', fontSize: 14, fontWeight: '700', padding: 12 },
});
