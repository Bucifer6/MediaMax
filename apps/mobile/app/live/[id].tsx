import { useLocalSearchParams } from 'expo-router';
import { VideoPlayerScreen } from '@/player/VideoPlayerScreen';

/** A crash here shows Close (iOS full-screen modals can't be swiped away), not only Try again. */
export { ScreenErrorBoundary as ErrorBoundary } from '@/components/ScreenErrorBoundary';

export default function LivePlayerRoute() {
  const { id, catchupStart, duration, category } = useLocalSearchParams<{ id: string; catchupStart?: string; duration?: string; category?: string }>();
  return (
    <VideoPlayerScreen
      key={`${id}-${catchupStart ?? 'live'}`}
      target={{ kind: 'live', channelId: id, catchupStart, durationMin: duration ? Number(duration) : undefined, categoryId: category }}
    />
  );
}
