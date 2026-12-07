/** Pick a place on a map (reference offer-request and work-order forms): click or drag the pin to set the GPS
 * coordinates, search a place by name (Macedonian results first); the place name fills the location text when
 * it is still empty. OpenStreetMap tiles and Photon geocoding, as the reference app used; Leaflet loads only
 * when a form with coordinates opens. */
import { useEffect, useRef, useState } from "react";
import type { Map as LeafletMap, Marker } from "leaflet";

import { Button } from "@/components/ui";
import { tr } from "@/i18n";

const DEFAULT: [number, number] = [41.6086, 21.7453];   // North Macedonia
const GEOCODER = "https://photon.komoot.io";

interface Props {
  lat: unknown;
  lng: unknown;
  /** Coordinates and, when found, the place name. */
  onPick?: (lat: number, lng: number, place?: string) => void;
  /** Only show the pin (detail pages). */
  readOnly?: boolean;
}

interface PhotonProps { name?: string; locality?: string; district?: string; city?: string; town?: string; village?: string;
  hamlet?: string; county?: string; state_district?: string; state?: string; country_code?: string }
interface Feature { geometry: { coordinates: [number, number] }; properties: PhotonProps }

/** "place, city, county" from a geocoder result (reference buildPlaceName). */
export function placeName(p: PhotonProps): string {
  const parts: string[] = [];
  const place = p.name || p.locality || p.district || "";
  const city = p.city || p.town || p.village || p.hamlet || "";
  const county = p.county || p.state_district || "";
  if (place && place !== city) parts.push(place);
  if (city) parts.push(city);
  if (county) parts.push(county);
  if (!parts.length && p.state) parts.push(p.state);
  return parts.join(", ");
}

const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

export function MapPicker({ lat, lng, onPick, readOnly }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const marker = useRef<Marker | null>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  const [query, setQuery] = useState("");
  const [note, setNote] = useState("");
  const saved = Number(lat) && Number(lng) ? [Number(lat), Number(lng)] as [number, number] : null;

  const reverse = async (la: number, lo: number) => {
    try {
      const r = await fetch(`${GEOCODER}/reverse?lat=${la}&lon=${lo}&lang=mk&limit=1`);
      const d = (await r.json()) as { features?: Feature[] };
      return d.features?.length ? placeName(d.features[0].properties) : undefined;
    } catch { return undefined; }
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const L = (await import("leaflet")).default;
      await import("leaflet/dist/leaflet.css");
      if (cancelled || !el.current || map.current) return;
      const m = L.map(el.current).setView(saved ?? DEFAULT, saved ? 15 : 9);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
        { maxZoom: 19, attribution: "© <a href=\"https://www.openstreetmap.org/copyright\">OpenStreetMap</a>" }).addTo(m);
      const icon = L.divIcon({ className: "ea-map-pin", iconSize: [18, 18], iconAnchor: [9, 9] });
      const place = (la: number, lo: number, fromUser: boolean) => {
        const p: [number, number] = [round6(la), round6(lo)];
        if (marker.current) marker.current.setLatLng(p);
        else {
          marker.current = L.marker(p, { icon, draggable: !readOnly }).addTo(m);
          marker.current.on("dragend", () => {
            const ll = marker.current!.getLatLng();
            place(ll.lat, ll.lng, true);
          });
        }
        if (fromUser) {
          pick.current?.(p[0], p[1]);
          void reverse(p[0], p[1]).then((name) => { if (name) pick.current?.(p[0], p[1], name); });
        }
      };
      if (saved) place(saved[0], saved[1], false);
      if (!readOnly) m.on("click", (e) => place(e.latlng.lat, e.latlng.lng, true));
      map.current = m;
      (m as LeafletMap & { _place?: typeof place })._place = place;
      window.setTimeout(() => m.invalidateSize(), 250);
    })();
    return () => { cancelled = true; map.current?.remove(); map.current = null; marker.current = null; };
    // the map is created once; later coordinate changes come from it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const search = async () => {
    const q = query.trim();
    if (!q || !map.current) return;
    setNote("");
    try {
      const r = await fetch(`${GEOCODER}/api/?q=${encodeURIComponent(q)}&limit=5&lang=mk`);
      const d = (await r.json()) as { features?: Feature[] };
      const list = d.features ?? [];
      if (!list.length) { setNote(tr("Местото не е пронајдено. Обидете се со поточно име.")); return; }
      const best = list.find((f) => f.properties.country_code === "mk") ?? list[0];
      const [lo, la] = best.geometry.coordinates;
      map.current.setView([la, lo], 15);
      (map.current as LeafletMap & { _place?: (a: number, b: number, u: boolean) => void })._place?.(la, lo, false);
      pick.current?.(round6(la), round6(lo), placeName(best.properties) || undefined);
    } catch {
      setNote(tr("Пребарувањето на мапа не е достапно."));
    }
  };

  if (readOnly) return <div ref={el} className="ea-map" role="img" aria-label={tr("Локација на мапа")} />;
  return (
    <div className="stack-sm">
      <div className="row-tight">
        <input className="form-control" value={query} placeholder={tr("Пребарај место…")} aria-label={tr("Пребарај место на мапа")}
          onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void search(); } }} />
        <Button onClick={() => void search()}>{tr("Најди")}</Button>
      </div>
      <div ref={el} className="ea-map" role="application" aria-label={tr("Мапа: кликнете за да поставите локација")} />
      <p className="xs muted">
        {saved ? `${saved[0]}, ${saved[1]} · ${tr("повлечете ја иглата за прецизирање")}` : tr("Кликнете на мапата за да ја поставите локацијата.")}
        {note ? <span className="tone-warning"> {note}</span> : null}
      </p>
    </div>
  );
}
