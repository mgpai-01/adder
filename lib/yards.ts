// MGP's yards: the fleet map's Yard board columns, purple outlines and ETA
// targets. A yard is placed one of two ways:
// - `address`: geocoded (TomTom), then matched to the Samsara geofence drawn
//   around it — addresses match the public website;
// - `samsaraPlace`: taken straight from the Samsara place (geofence) with that
//   name, for yards without a street address of their own (e.g. FedEx #26).
// Moving or adding a yard is a one-line change here.
// `production`: one of the yards where pallets are built. The header's yard
// alert (lib/yardWatch) watches only these for running out of trailers.
// `samsaraPlaceId`: the Samsara place's permanent ID. It never changes when
// the place is renamed in Samsara, so a rename can't drop a yard off the board
// (that's how "FedEx #26" vanished). Looked up first; name/address are fallbacks.
// A place-only yard (no address) shows Samsara's current place name.
export type Yard = { id: string; name: string; address?: string; samsaraPlace?: string; samsaraPlaceId?: string; production?: boolean };

export const YARDS: Yard[] = [
  { id: "sultana", name: "Sultana (Fontana)", samsaraPlaceId: "12098573", address: "8386 Sultana Ave, Fontana, CA 92335", production: true },
  // Shown as "Meza", the yard's name (Samsara: "MEZA YARD 14619 MERRILL AVE").
  // The id stays "merrill" so saved yard-alert timers keep working.
  { id: "merrill", name: "Meza (Fontana)", samsaraPlaceId: "6100002488283", address: "14619 Merrill Ave, Fontana, CA 92335", production: true },
  { id: "citrus", name: "Citrus (Riverside)", samsaraPlaceId: "6100000327517", address: "1326 W Citrus St, Riverside, CA 92507", production: true },
  // Samsara no longer has a place named "FedEx #26": the FedEx site at
  // 330 Resource Dr is two places side by side, Down Stairs and Up Stairs.
  { id: "fedex", name: "FedEx Down Stairs", samsaraPlaceId: "24900088", samsaraPlace: "FedEx Down Stairs" },
  { id: "fedexup", name: "FedEx Up Stairs", samsaraPlaceId: "6100003842015", samsaraPlace: "Fedex Up Stairs" },
  // Samsara place "US Elogistic 1002 S Carnegie Ave ONTARIO" — named in full
  // because other Samsara places also mention US Elogistic (e.g. Tamarind).
  { id: "uselogistic", name: "US Elogistic (Ontario)", samsaraPlaceId: "6100002982931", samsaraPlace: "US Elogistic 1002 S Carnegie" }
];

// One yard's drive time from a truck/trailer (from /api/samsara/eta).
export type YardEta = {
  yardId: string;
  name: string;
  address: string;
  minutes?: number;
  miles?: number;
  trafficDelayMinutes?: number;
  arrival?: string;
  error?: string;
  // The truck route as [lat, lng] points (thinned out), and the yard's spot,
  // for drawing on the map.
  path?: Array<[number, number]>;
  yardLat?: number;
  yardLng?: number;
};

// A yard as the fleet map draws it: its spot plus the area that counts as
// "at the yard" — the matching Samsara geofence when there is one
// (`placeName`), else a circle around the address.
export type YardArea = {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  radiusMeters: number | null;
  polygon: Array<[number, number]> | null;
  placeName: string;
  placeId: string;
};
