import { Stack } from 'expo-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { LocalizationProvider } from '../src/localization';

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } });

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <LocalizationProvider>
        <QueryClientProvider client={queryClient}>
          <StatusBar style="light" backgroundColor="#1a5f7a" />
          <Stack screenOptions={{ headerShown: false }} />
        </QueryClientProvider>
      </LocalizationProvider>
    </SafeAreaProvider>
  );
}
