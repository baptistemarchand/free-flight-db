<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { Circle, Map as LeafletMap, Marker } from 'leaflet';
  import iconUrl from 'leaflet/dist/images/marker-icon.png';
  import iconRetinaUrl from 'leaflet/dist/images/marker-icon-2x.png';
  import shadowUrl from 'leaflet/dist/images/marker-shadow.png';
  import { DEFAULT_RADIUS_KM, MAX_RADIUS_KM, MIN_RADIUS_KM, type AreaMode } from '$lib/area';

  // The fields are plain inputs of the page's GET form, so the filter works without JS; the map
  // only fills them in.
  let {
    mode = $bindable(),
    lat = $bindable(),
    lon = $bindable(),
    radius = $bindable(),
    open = $bindable(false),
  }: { mode: AreaMode; lat: string; lon: string; radius: number | null; open?: boolean } = $props();

  const MODE_LABELS: Record<AreaMode, string> = { takeoff: 'Takes off in', landing: 'Lands in' };
  /** The Alps, where most of the corpus flies, until a point is picked. */
  const DEFAULT_VIEW = { center: [46.2, 8.5] as [number, number], zoom: 6 };

  let mapEl: HTMLDivElement | undefined = $state();
  let L: typeof import('leaflet') | undefined = $state.raw();
  let map: LeafletMap | undefined = $state.raw();
  let marker: Marker | undefined;
  let circle: Circle | undefined;
  let loading = false;

  const center = $derived.by((): [number, number] | null => {
    const la = Number(lat);
    const lo = Number(lon);
    if (!lat.trim() || !lon.trim() || !(Math.abs(la) <= 90 && Math.abs(lo) <= 180)) return null;
    return [la, lo];
  });
  const radiusM = $derived(
    Math.min(
      Math.max(radius != null && Number.isFinite(radius) ? radius : DEFAULT_RADIUS_KM, MIN_RADIUS_KM),
      MAX_RADIUS_KM,
    ) * 1000,
  );

  function setCenter(ll: { lat: number; lng: number }) {
    lat = ll.lat.toFixed(5);
    lon = ll.lng.toFixed(5);
  }

  // Leaflet and the OSM tiles load only once the panel is opened: every /browse visitor would
  // otherwise send their IP to OpenStreetMap for a map most of them never use.
  $effect(() => {
    if (open && mapEl && !map && !loading) init(mapEl);
  });

  async function init(el: HTMLDivElement) {
    loading = true;
    const lib = (await import('leaflet')).default;
    await import('leaflet/dist/leaflet.css');
    const m = lib.map(el, { attributionControl: true });
    lib
      .tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '© OpenStreetMap contributors',
      })
      .addTo(m);
    if (center) m.fitBounds(lib.latLng(center).toBounds(radiusM * 2), { padding: [20, 20] });
    else m.setView(DEFAULT_VIEW.center, DEFAULT_VIEW.zoom);
    m.on('click', (e) => setCenter(e.latlng));
    L = lib;
    map = m;
  }

  // Draws the point and its circle from the fields, whichever way they changed.
  $effect(() => {
    if (!L || !map) return;
    const c = center;
    const r = radiusM;
    if (!c) {
      marker?.remove();
      circle?.remove();
      marker = circle = undefined;
      return;
    }
    if (!marker || !circle) {
      // Bundlers break Leaflet's default icon paths, so the images are passed explicitly.
      const icon = L.icon({ iconUrl, iconRetinaUrl, shadowUrl, iconSize: [25, 41], iconAnchor: [12, 41] });
      circle = L.circle(c, { radius: r, color: '#dc2626', weight: 2 }).addTo(map);
      const mk = L.marker(c, { draggable: true, icon }).addTo(map);
      mk.on('drag', () => circle?.setLatLng(mk.getLatLng()));
      mk.on('dragend', () => setCenter(mk.getLatLng()));
      marker = mk;
    } else {
      marker.setLatLng(c);
      circle.setLatLng(c).setRadius(r);
    }
  });

  onDestroy(() => map?.remove());
</script>

<details class="w-full" bind:open>
  <summary class="cursor-pointer text-sm text-gray-600">Area</summary>
  <div class="mt-3 flex flex-col gap-3">
    <p class="text-xs text-gray-500">Click the map or drag the marker to pick a point, then set a radius.</p>
    <div bind:this={mapEl} class="h-72 w-full rounded-lg border border-gray-200"></div>
    <div class="flex flex-wrap items-end gap-3">
      <label class="flex flex-col gap-1 text-xs text-gray-500">
        Flights that
        <select class="rounded-md border border-gray-300 p-1.5" name="area" bind:value={mode}>
          {#each Object.entries(MODE_LABELS) as [value, label] (value)}
            <option {value}>{label}</option>
          {/each}
        </select>
      </label>
      <label class="flex flex-col gap-1 text-xs text-gray-500">
        Latitude
        <input class="w-28 rounded-md border border-gray-300 p-1.5" name="lat" inputmode="decimal" bind:value={lat} />
      </label>
      <label class="flex flex-col gap-1 text-xs text-gray-500">
        Longitude
        <input class="w-28 rounded-md border border-gray-300 p-1.5" name="lon" inputmode="decimal" bind:value={lon} />
      </label>
      <label class="flex flex-col gap-1 text-xs text-gray-500">
        Radius (km)
        <input
          class="w-20 rounded-md border border-gray-300 p-1.5"
          type="number"
          name="r"
          min={MIN_RADIUS_KM}
          max={MAX_RADIUS_KM}
          step="any"
          bind:value={radius}
        />
      </label>
    </div>
  </div>
</details>
