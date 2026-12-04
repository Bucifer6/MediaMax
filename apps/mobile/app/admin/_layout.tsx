/**
 * Server administration (phones and tablets): the web admin's sections for administrators. Not on TV builds, and
 * anyone who isn't an administrator is sent back (the server refuses their admin requests anyway).
 */
import { Redirect, Stack } from 'expo-router';
import { Platform } from 'react-native';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';

export default function AdminLayout() {
  const t = useTheme();
  const { user, status } = useSession();
  if (t.isTV || (status === 'signed-in' && !user?.isAdmin)) return <Redirect href="/" />;
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: t.colors.background },
        animation: Platform.OS === 'android' ? 'fade_from_bottom' : 'default',
      }}
    />
  );
}
