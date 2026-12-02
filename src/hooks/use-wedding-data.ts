import { useQuery } from "@tanstack/react-query";
import { getPublicWeddingData, getGuestById } from "@/lib/weddingStore";

// Shared cache keys so the invite envelope (/invite/:guestId) and the full
// invitation (/wedding/:guestId) reuse the same fetched data instead of each
// triggering its own loading screen.
const FIVE_MINUTES = 5 * 60 * 1000;

// Which wedding a public page shows: the guest's own (/invite/:guestId), the one
// with this slug (/w/:slug), or the default wedding (/wedding). Data is null when
// nothing matches (removed guest, unknown slug).
export const useWeddingData = (ref: { guestId?: string; slug?: string } = {}) =>
  useQuery({
    queryKey: ["weddingData", ref.guestId ?? ref.slug ?? "default"],
    queryFn: () => getPublicWeddingData(ref),
    staleTime: FIVE_MINUTES,
    gcTime: 30 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

export const useGuest = (guestId?: string) =>
  useQuery({
    queryKey: ["guest", guestId],
    queryFn: () => getGuestById(guestId as string),
    enabled: Boolean(guestId),
    retry: 1,
    staleTime: FIVE_MINUTES,
    refetchOnWindowFocus: false,
  });
