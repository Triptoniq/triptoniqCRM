/**
 * Airport list for the flight From/To pickers (migration 018 stores the
 * 3-letter IATA code). Indian commercial airports + popular international
 * destinations. To add one, append a row — nothing else changes.
 * Pure data + search, no I/O, unit tested in `airports.test.ts`.
 */

export type Airport = {
  code: string; // IATA, 3 capital letters
  city: string;
  name: string;
  country: string;
};

export const AIRPORTS: readonly Airport[] = [
  // ── India ──────────────────────────────────────────────
  { code: "DEL", city: "Delhi", name: "Indira Gandhi International", country: "India" },
  { code: "BOM", city: "Mumbai", name: "Chhatrapati Shivaji Maharaj International", country: "India" },
  { code: "NMI", city: "Navi Mumbai", name: "Navi Mumbai International", country: "India" },
  { code: "BLR", city: "Bengaluru", name: "Kempegowda International", country: "India" },
  { code: "MAA", city: "Chennai", name: "Chennai International", country: "India" },
  { code: "CCU", city: "Kolkata", name: "Netaji Subhas Chandra Bose International", country: "India" },
  { code: "HYD", city: "Hyderabad", name: "Rajiv Gandhi International", country: "India" },
  { code: "AMD", city: "Ahmedabad", name: "Sardar Vallabhbhai Patel International", country: "India" },
  { code: "COK", city: "Kochi", name: "Cochin International", country: "India" },
  { code: "GOI", city: "Goa", name: "Dabolim", country: "India" },
  { code: "GOX", city: "Goa", name: "Manohar International (Mopa)", country: "India" },
  { code: "PNQ", city: "Pune", name: "Pune International", country: "India" },
  { code: "JAI", city: "Jaipur", name: "Jaipur International", country: "India" },
  { code: "LKO", city: "Lucknow", name: "Chaudhary Charan Singh International", country: "India" },
  { code: "TRV", city: "Thiruvananthapuram", name: "Trivandrum International", country: "India" },
  { code: "CCJ", city: "Kozhikode", name: "Calicut International", country: "India" },
  { code: "CNN", city: "Kannur", name: "Kannur International", country: "India" },
  { code: "IXE", city: "Mangaluru", name: "Mangalore International", country: "India" },
  { code: "GAU", city: "Guwahati", name: "Lokpriya Gopinath Bordoloi International", country: "India" },
  { code: "PAT", city: "Patna", name: "Jay Prakash Narayan", country: "India" },
  { code: "BBI", city: "Bhubaneswar", name: "Biju Patnaik International", country: "India" },
  { code: "IXC", city: "Chandigarh", name: "Chandigarh International", country: "India" },
  { code: "ATQ", city: "Amritsar", name: "Sri Guru Ram Dass Jee International", country: "India" },
  { code: "SXR", city: "Srinagar", name: "Srinagar International", country: "India" },
  { code: "IXJ", city: "Jammu", name: "Jammu", country: "India" },
  { code: "IXL", city: "Leh", name: "Kushok Bakula Rimpochee", country: "India" },
  { code: "DED", city: "Dehradun", name: "Jolly Grant", country: "India" },
  { code: "VNS", city: "Varanasi", name: "Lal Bahadur Shastri International", country: "India" },
  { code: "AYJ", city: "Ayodhya", name: "Maharishi Valmiki International", country: "India" },
  { code: "IXD", city: "Prayagraj", name: "Prayagraj", country: "India" },
  { code: "GOP", city: "Gorakhpur", name: "Gorakhpur", country: "India" },
  { code: "KNU", city: "Kanpur", name: "Kanpur", country: "India" },
  { code: "AGR", city: "Agra", name: "Agra", country: "India" },
  { code: "IXB", city: "Bagdogra", name: "Bagdogra International", country: "India" },
  { code: "IXR", city: "Ranchi", name: "Birsa Munda", country: "India" },
  { code: "DGH", city: "Deoghar", name: "Deoghar", country: "India" },
  { code: "GAY", city: "Gaya", name: "Gaya International", country: "India" },
  { code: "DBR", city: "Darbhanga", name: "Darbhanga", country: "India" },
  { code: "NAG", city: "Nagpur", name: "Dr. Babasaheb Ambedkar International", country: "India" },
  { code: "IDR", city: "Indore", name: "Devi Ahilyabai Holkar International", country: "India" },
  { code: "BHO", city: "Bhopal", name: "Raja Bhoj", country: "India" },
  { code: "GWL", city: "Gwalior", name: "Rajmata Vijaya Raje Scindia", country: "India" },
  { code: "JLR", city: "Jabalpur", name: "Jabalpur", country: "India" },
  { code: "RPR", city: "Raipur", name: "Swami Vivekananda", country: "India" },
  { code: "VTZ", city: "Visakhapatnam", name: "Visakhapatnam International", country: "India" },
  { code: "VGA", city: "Vijayawada", name: "Vijayawada International", country: "India" },
  { code: "RJA", city: "Rajahmundry", name: "Rajahmundry", country: "India" },
  { code: "TIR", city: "Tirupati", name: "Tirupati", country: "India" },
  { code: "CJB", city: "Coimbatore", name: "Coimbatore International", country: "India" },
  { code: "IXM", city: "Madurai", name: "Madurai", country: "India" },
  { code: "TRZ", city: "Tiruchirappalli", name: "Tiruchirappalli International", country: "India" },
  { code: "IXZ", city: "Port Blair", name: "Veer Savarkar International", country: "India" },
  { code: "UDR", city: "Udaipur", name: "Maharana Pratap", country: "India" },
  { code: "JDH", city: "Jodhpur", name: "Jodhpur", country: "India" },
  { code: "STV", city: "Surat", name: "Surat International", country: "India" },
  { code: "BDQ", city: "Vadodara", name: "Vadodara", country: "India" },
  { code: "BHJ", city: "Bhuj", name: "Bhuj", country: "India" },
  { code: "IXU", city: "Aurangabad", name: "Chhatrapati Sambhajinagar", country: "India" },
  { code: "SAG", city: "Shirdi", name: "Shirdi", country: "India" },
  { code: "HBX", city: "Hubballi", name: "Hubballi", country: "India" },
  { code: "IXG", city: "Belagavi", name: "Belagavi", country: "India" },
  { code: "MYQ", city: "Mysuru", name: "Mysore", country: "India" },
  { code: "KUU", city: "Kullu", name: "Bhuntar", country: "India" },
  { code: "DHM", city: "Dharamshala", name: "Kangra (Gaggal)", country: "India" },
  { code: "SLV", city: "Shimla", name: "Shimla", country: "India" },
  { code: "IXA", city: "Agartala", name: "Maharaja Bir Bikram", country: "India" },
  { code: "IMF", city: "Imphal", name: "Imphal International", country: "India" },
  { code: "DIB", city: "Dibrugarh", name: "Dibrugarh", country: "India" },
  { code: "JRH", city: "Jorhat", name: "Jorhat", country: "India" },
  { code: "IXS", city: "Silchar", name: "Silchar", country: "India" },
  { code: "SHL", city: "Shillong", name: "Shillong", country: "India" },
  { code: "AJL", city: "Aizawl", name: "Lengpui", country: "India" },
  { code: "DMU", city: "Dimapur", name: "Dimapur", country: "India" },

  // ── Middle East ────────────────────────────────────────
  { code: "DXB", city: "Dubai", name: "Dubai International", country: "UAE" },
  { code: "AUH", city: "Abu Dhabi", name: "Zayed International", country: "UAE" },
  { code: "SHJ", city: "Sharjah", name: "Sharjah International", country: "UAE" },
  { code: "DOH", city: "Doha", name: "Hamad International", country: "Qatar" },
  { code: "MCT", city: "Muscat", name: "Muscat International", country: "Oman" },
  { code: "BAH", city: "Bahrain", name: "Bahrain International", country: "Bahrain" },
  { code: "KWI", city: "Kuwait City", name: "Kuwait International", country: "Kuwait" },
  { code: "RUH", city: "Riyadh", name: "King Khalid International", country: "Saudi Arabia" },
  { code: "JED", city: "Jeddah", name: "King Abdulaziz International", country: "Saudi Arabia" },
  { code: "DMM", city: "Dammam", name: "King Fahd International", country: "Saudi Arabia" },

  // ── South & South-East Asia ────────────────────────────
  { code: "MLE", city: "Malé", name: "Velana International", country: "Maldives" },
  { code: "CMB", city: "Colombo", name: "Bandaranaike International", country: "Sri Lanka" },
  { code: "KTM", city: "Kathmandu", name: "Tribhuvan International", country: "Nepal" },
  { code: "PBH", city: "Paro", name: "Paro International", country: "Bhutan" },
  { code: "DAC", city: "Dhaka", name: "Hazrat Shahjalal International", country: "Bangladesh" },
  { code: "SIN", city: "Singapore", name: "Changi", country: "Singapore" },
  { code: "BKK", city: "Bangkok", name: "Suvarnabhumi", country: "Thailand" },
  { code: "DMK", city: "Bangkok", name: "Don Mueang International", country: "Thailand" },
  { code: "HKT", city: "Phuket", name: "Phuket International", country: "Thailand" },
  { code: "KBV", city: "Krabi", name: "Krabi International", country: "Thailand" },
  { code: "KUL", city: "Kuala Lumpur", name: "Kuala Lumpur International", country: "Malaysia" },
  { code: "DPS", city: "Bali", name: "Ngurah Rai International (Denpasar)", country: "Indonesia" },
  { code: "CGK", city: "Jakarta", name: "Soekarno-Hatta International", country: "Indonesia" },
  { code: "MNL", city: "Manila", name: "Ninoy Aquino International", country: "Philippines" },
  { code: "SGN", city: "Ho Chi Minh City", name: "Tan Son Nhat International", country: "Vietnam" },
  { code: "HAN", city: "Hanoi", name: "Noi Bai International", country: "Vietnam" },
  { code: "DAD", city: "Da Nang", name: "Da Nang International", country: "Vietnam" },

  // ── East Asia ──────────────────────────────────────────
  { code: "HKG", city: "Hong Kong", name: "Hong Kong International", country: "Hong Kong" },
  { code: "PVG", city: "Shanghai", name: "Pudong International", country: "China" },
  { code: "PEK", city: "Beijing", name: "Capital International", country: "China" },
  { code: "NRT", city: "Tokyo", name: "Narita International", country: "Japan" },
  { code: "HND", city: "Tokyo", name: "Haneda", country: "Japan" },
  { code: "KIX", city: "Osaka", name: "Kansai International", country: "Japan" },
  { code: "ICN", city: "Seoul", name: "Incheon International", country: "South Korea" },

  // ── Central Asia & Caucasus ────────────────────────────
  { code: "GYD", city: "Baku", name: "Heydar Aliyev International", country: "Azerbaijan" },
  { code: "TBS", city: "Tbilisi", name: "Tbilisi International", country: "Georgia" },
  { code: "ALA", city: "Almaty", name: "Almaty International", country: "Kazakhstan" },

  // ── Europe ─────────────────────────────────────────────
  { code: "LHR", city: "London", name: "Heathrow", country: "United Kingdom" },
  { code: "LGW", city: "London", name: "Gatwick", country: "United Kingdom" },
  { code: "MAN", city: "Manchester", name: "Manchester", country: "United Kingdom" },
  { code: "CDG", city: "Paris", name: "Charles de Gaulle", country: "France" },
  { code: "FRA", city: "Frankfurt", name: "Frankfurt", country: "Germany" },
  { code: "MUC", city: "Munich", name: "Munich", country: "Germany" },
  { code: "AMS", city: "Amsterdam", name: "Schiphol", country: "Netherlands" },
  { code: "ZRH", city: "Zurich", name: "Zurich", country: "Switzerland" },
  { code: "GVA", city: "Geneva", name: "Geneva", country: "Switzerland" },
  { code: "VIE", city: "Vienna", name: "Vienna International", country: "Austria" },
  { code: "FCO", city: "Rome", name: "Fiumicino", country: "Italy" },
  { code: "MXP", city: "Milan", name: "Malpensa", country: "Italy" },
  { code: "BCN", city: "Barcelona", name: "El Prat", country: "Spain" },
  { code: "MAD", city: "Madrid", name: "Barajas", country: "Spain" },
  { code: "IST", city: "Istanbul", name: "Istanbul", country: "Turkey" },
  { code: "ATH", city: "Athens", name: "Athens International", country: "Greece" },
  { code: "PRG", city: "Prague", name: "Václav Havel", country: "Czechia" },
  { code: "CPH", city: "Copenhagen", name: "Kastrup", country: "Denmark" },
  { code: "HEL", city: "Helsinki", name: "Helsinki-Vantaa", country: "Finland" },

  // ── Americas ───────────────────────────────────────────
  { code: "JFK", city: "New York", name: "John F. Kennedy International", country: "USA" },
  { code: "EWR", city: "New York", name: "Newark Liberty International", country: "USA" },
  { code: "ORD", city: "Chicago", name: "O'Hare International", country: "USA" },
  { code: "SFO", city: "San Francisco", name: "San Francisco International", country: "USA" },
  { code: "LAX", city: "Los Angeles", name: "Los Angeles International", country: "USA" },
  { code: "IAD", city: "Washington", name: "Dulles International", country: "USA" },
  { code: "YYZ", city: "Toronto", name: "Pearson International", country: "Canada" },
  { code: "YVR", city: "Vancouver", name: "Vancouver International", country: "Canada" },

  // ── Oceania ────────────────────────────────────────────
  { code: "SYD", city: "Sydney", name: "Kingsford Smith", country: "Australia" },
  { code: "MEL", city: "Melbourne", name: "Tullamarine", country: "Australia" },
  { code: "BNE", city: "Brisbane", name: "Brisbane", country: "Australia" },
  { code: "PER", city: "Perth", name: "Perth", country: "Australia" },
  { code: "AKL", city: "Auckland", name: "Auckland", country: "New Zealand" },

  // ── Africa & Indian Ocean ──────────────────────────────
  { code: "MRU", city: "Mauritius", name: "Sir Seewoosagur Ramgoolam International", country: "Mauritius" },
  { code: "SEZ", city: "Seychelles", name: "Seychelles International", country: "Seychelles" },
  { code: "NBO", city: "Nairobi", name: "Jomo Kenyatta International", country: "Kenya" },
  { code: "JNB", city: "Johannesburg", name: "O. R. Tambo International", country: "South Africa" },
  { code: "CPT", city: "Cape Town", name: "Cape Town International", country: "South Africa" },
  { code: "CAI", city: "Cairo", name: "Cairo International", country: "Egypt" },
];

const BY_CODE = new Map(AIRPORTS.map((a) => [a.code, a]));

export function airportByCode(code: string | null | undefined): Airport | undefined {
  return code ? BY_CODE.get(code.toUpperCase()) : undefined;
}

/** "Delhi (DEL)" — label for a picked airport. */
export function airportLabel(a: Airport): string {
  return `${a.city} (${a.code})`;
}

/**
 * Flight-site style search: exact code first, then city starts-with, then
 * any word of city/name/country starting with the query, then contains.
 * Empty query → the full list (India first, as listed).
 */
export function searchAirports(query: string, limit = 8): Airport[] {
  const q = query.trim().toLowerCase();
  if (!q) return AIRPORTS.slice(0, limit);

  const rank = (a: Airport): number => {
    const city = a.city.toLowerCase();
    const hay = `${city} ${a.name.toLowerCase()} ${a.country.toLowerCase()}`;
    if (a.code.toLowerCase() === q) return 0;
    if (city.startsWith(q)) return 1;
    if (hay.split(/[\s()\-.]+/).some((w) => w.startsWith(q))) return 2;
    if (hay.includes(q) || a.code.toLowerCase().startsWith(q)) return 3;
    return -1;
  };

  return AIRPORTS.map((a, i) => ({ a, i, r: rank(a) }))
    .filter((x) => x.r >= 0)
    .sort((x, y) => x.r - y.r || x.i - y.i)
    .slice(0, limit)
    .map((x) => x.a);
}
