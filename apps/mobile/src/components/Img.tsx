import { Image, type ImageContentFit } from 'expo-image';
import { PixelRatio, Platform, type StyleProp, type ImageStyle } from 'react-native';
import { useSession } from '@/state/session';

const WIDTH_BUCKETS = [160, 320, 480, 640, 960, 1280, 1920];
function bucketWidth(pt: number): number {
  // Cap DPR to 1 on TVs (4K TVs otherwise decode 3840px bitmaps per focus settle) and snap to cache-friendly buckets.
  const raw = Platform.isTV ? Math.min(pt, 1280) : PixelRatio.getPixelSizeForLayoutSize(pt);
  for (const b of WIDTH_BUCKETS) if (raw <= b) return b;
  return 1920;
}

/** Server image (server-relative path) or an absolute/local URI. */
export function Img({
  path,
  width,
  style,
  contentFit = 'cover',
  transition = 250,
  priority,
  blurRadius,
}: {
  path: string | null | undefined;
  /** Rendered width in points; used to ask the server for a right-sized image. */
  width?: number;
  style?: StyleProp<ImageStyle>;
  contentFit?: ImageContentFit;
  transition?: number;
  priority?: 'low' | 'normal' | 'high';
  blurRadius?: number;
}) {
  const { api } = useSession();
  if (!path) return null;
  const isLocal = /^(file|content|data|asset):/i.test(path);
  const uri = isLocal ? path : api ? api.image(path, width ? bucketWidth(width) : undefined) : null;
  if (!uri) return null;
  return (
    <Image
      source={{ uri }}
      style={style}
      contentFit={contentFit}
      transition={transition}
      cachePolicy="memory-disk"
      recyclingKey={uri}
      priority={priority}
      blurRadius={blurRadius}
    />
  );
}
