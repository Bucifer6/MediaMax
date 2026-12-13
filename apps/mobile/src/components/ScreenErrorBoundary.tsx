/**
 * Error boundary for the full-screen routes (player/[id], live/[id], live/multiview, photo/[id], settings/wrapped):
 * each exports it as `ErrorBoundary`, so expo-router draws it in place of the crashed screen, inside the Stack. Close
 * leaves that screen (the root boundary can't: it replaces the navigator). These are iOS full-screen modals, which can't
 * be swiped away.
 */
import type { ErrorBoundaryProps } from 'expo-router';
import { leave } from '@/utils/leave';
import { CrashScreen } from './CrashScreen';

export function ScreenErrorBoundary(props: ErrorBoundaryProps) {
  return <CrashScreen {...props} onLeave={() => leave()} />;
}
