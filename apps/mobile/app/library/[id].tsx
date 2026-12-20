/** A library (Movies, Shows, Music…): the screen is src/screens/Library.tsx, shared with the phones' Music tab. */
import { useLocalSearchParams } from 'expo-router';
import type { ItemSort } from '@/api/types';
import { LibraryView } from '@/screens/Library';

export default function LibraryScreen() {
  const params = useLocalSearchParams<{ id: string; sort?: ItemSort; genre?: string }>();
  return <LibraryView key={params.id} id={params.id} sort={params.sort} genre={params.genre} />;
}
