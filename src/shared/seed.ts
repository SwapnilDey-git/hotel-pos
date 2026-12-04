import type { AppData, MenuItem, Room, Settings } from './types';

export const DEFAULT_SETTINGS: Settings = {
  hotelName: 'Kinley Homestay',
  address: '27H4+3GJ, Hill Cart Rd, near Tara Mandir, Nimki Dara, Darjeeling, West Bengal 734101',
  phone: '+91 93301 44796',
  taxEnabled: false,
  taxRateBp: 0,
  taxLabel: 'GST',
  roundToRupee: true,
  billPrefix: 'KH',
  setupDone: false,
};

const MENU_NAMES = [
  'Fish thali',
  'Chicken thali',
  'Veg thali',
  'Egg thali',
  'Chicken curry',
  'Paneer sabji',
  'Fish curry',
  'Aloor dum',
  'Aloor paratha',
  'Bread & butter',
  'Tea',
  'Coffee',
];

/** Prices start at ₹0: the owner sets real prices on first run. */
export function seedMenu(): MenuItem[] {
  return MENU_NAMES.map((name, i) => ({
    id: `M${(i + 1).toString().padStart(3, '0')}`,
    name,
    pricePaise: 0,
    active: true,
    sort: (i + 1) * 10,
  }));
}

/** Two rooms of each type to start with; the owner adjusts numbers and rates in Settings. */
export function seedRooms(): Room[] {
  return [
    { number: '101', type: 'View room', ratePaise: 0, active: true },
    { number: '102', type: 'View room', ratePaise: 0, active: true },
    { number: '201', type: '4 bedded room', ratePaise: 0, active: true },
    { number: '202', type: '4 bedded room', ratePaise: 0, active: true },
    { number: '301', type: 'Deluxe room', ratePaise: 0, active: true },
    { number: '302', type: 'Deluxe room', ratePaise: 0, active: true },
  ];
}

export function seedData(): AppData {
  return {
    settings: { ...DEFAULT_SETTINGS },
    rooms: seedRooms(),
    menu: seedMenu(),
    stays: [],
    orders: [],
    payments: [],
    bills: [],
  };
}

export function nextMenuId(menu: readonly MenuItem[]): string {
  const max = menu.reduce((m, item) => {
    const n = Number(/^M(\d+)$/.exec(item.id)?.[1] ?? 0);
    return Math.max(m, n);
  }, 0);
  return `M${(max + 1).toString().padStart(3, '0')}`;
}
