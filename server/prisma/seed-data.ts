// 15 starter products for the demo shop. Prices in paise (40 rupees = 4000).
// Aliases are a starting list in Hindi, Malayalam and English; a native speaker
// should review them before the pilot.
export type SeedProduct = {
  name: string;
  unit: string;
  pricePaise: number;
  stock: number;
  aliases: string[];
};

export const SEED_PRODUCTS: SeedProduct[] = [
  { name: "Sugar", unit: "kg", pricePaise: 4000, stock: 20, aliases: ["cheeni", "panchasara"] },
  { name: "Tomato", unit: "kg", pricePaise: 4000, stock: 15, aliases: ["tamatar", "thakkali"] },
  { name: "Biscuit", unit: "packet", pricePaise: 1000, stock: 30, aliases: ["biskut", "biskattu"] },
  { name: "Milma Milk", unit: "packet", pricePaise: 2800, stock: 12, aliases: ["milma", "milma paal"] },
  { name: "Milma Curd", unit: "packet", pricePaise: 2500, stock: 8, aliases: ["curd", "dahi", "thairu"] },
  { name: "Dairy Milk", unit: "piece", pricePaise: 2000, stock: 2, aliases: ["dairy milk chocolate", "chocolate"] },
  { name: "Coconut Oil", unit: "litre", pricePaise: 18000, stock: 6, aliases: ["velichenna", "nariyal tel", "thenga enna"] },
  { name: "Sunflower Oil", unit: "litre", pricePaise: 15000, stock: 10, aliases: ["oil", "khaana tel", "enna"] },
  { name: "Rice", unit: "kg", pricePaise: 5500, stock: 40, aliases: ["chawal", "arisi"] },
  { name: "Wheat Flour", unit: "kg", pricePaise: 4500, stock: 25, aliases: ["atta", "gehu ka atta", "gothambu podi"] },
  { name: "Toor Dal", unit: "kg", pricePaise: 13000, stock: 10, aliases: ["arhar dal", "thuvara parippu"] },
  { name: "Salt", unit: "kg", pricePaise: 2200, stock: 15, aliases: ["namak", "uppu"] },
  { name: "Tea Powder", unit: "packet", pricePaise: 11000, stock: 9, aliases: ["chai patti", "chaya podi"] },
  { name: "Matchbox", unit: "box", pricePaise: 500, stock: 50, aliases: ["machis", "theepetti"] },
  { name: "Bath Soap", unit: "piece", pricePaise: 3500, stock: 18, aliases: ["soap", "sabun", "kulikkana soap"] },
];
