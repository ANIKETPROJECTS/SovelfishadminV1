const LINE_LOCATIONS = {
  central_line: `CSMT (Chhatrapati Shivaji Maharaj Terminus)
Masjid Bunder
Sandhurst Road
Byculla
Chinchpokli
Currey Road
Parel
Dadar
Matunga
Sion
Kurla
Vidya Vihar
Ghatkopar
Vikhroli
Kanjur Marg
Bhandup
Nahur
Mulund
Thane
Kalwa
Mumbra
Diva
Kopar
Dombivli
Thakurli
Kalyan
Shahad
Ambivli
Titwala
Khadavali
Vashind
Asangaon
Atgaon
Thansit
Khardi
Umbermali
Kasara
Vithalwadi
Ulhasnagar
Ambernath
Badlapur
Vangani
Shelu
Neral
Bhivpuri Road
Karjat
Palasdhari
Kelavali
Dolavali
Lowjee
Khopoli
Kharbao
Bhiwandi Road
Dativali
Nilje
Saki Naka
Asalpha
Jagruti Nagar
Fort
Mazgaon
Lalbaug
Dharavi
Chheda Nagar
Powai
Ghodbunder Road
Majiwada
Manpada
Kolshet
Naupada
Vartak Nagar
Wagle Estate
Bhiwandi
Matheran`,
  harbour_line: `Dockyard Road
Reay Road
Cotton Green
Sewri
Wadala
King’s Circle
GTB Nagar
Chunabhatti
Tilak Nagar
Chembur
Govandi
Mankhurd
Vashi
Sanpada
Juinagar
Nerul
Seawood Darave
Belapur
CBD Belapur
Kharghar
Manasarovar
Khandeshwar
Panvel
Digha Gaon
Airoli (store)
Rabale
Ghansoli
Kopar Khairane
Turbhe
Sagar Sangam
Targhar
Bamandongri
Kharkopar
Gavan
Ranjan Pada
Nhava Sheva
Dronagiri
Uran
Taloja
Kalamboli
Somatne
Rasayani
Apta
Jite
Hamrapur
Pen
Kasu
Nagothane
Roha
Acharya Atre Nagar
Bhakti Park
Mysore Colony
Chembur – Wadala – Mahalaxmi stops (Monorail)
Antop Hill
Deonar
Trombay
Mahape
Kamothe
Ulwe`,
  western_line: `Churchgate
Marine Lines
Charni Road
Grant Road
Mumbai Central
Mahalaxmi
Lower Parel
Prabhadevi
Matunga Road
Mahim
Bandra
Khar Road
Santacruz
Vile Parle
Andheri
Jogeshwari
Ram Mandir
Goregaon
Malad
Kandivali
Borivali
Dahisar
Mira Road
Bhayandar
Naigaon
Vasai Road
Nalasopara
Virar
Vaitarna
Saphale
Kelve Road
Palghar
Umroli
Boisar
Vangaon
Dahanu Road
Juchandra
Kaman Road
Versova
D N Nagar
Azad Nagar
Western Express Highway
Chakala / JB Nagar
Airport Road
Marol Naka
Sant Gadge Maharaj Chowk
Jacob Circle
Colaba (Gateway of India)
Cuffe Parade
Nariman Point
Girgaon
Walkeshwar
Malabar Hill
Kemps Corner
Cumballa Hill
Breach Candy
Tardeo
Agripada
Worli
Juhu
Lokhandwala
Oshiwara
Madh Island
Malvani
Gorai
Bandra Kurla Complex (BKC)`,
};

const LINE_DETAILS = [
  { id: "central_line", title: "Central Line" },
  { id: "harbour_line", title: "Harbour Line" },
  { id: "western_line", title: "Western Line" },
];

const NAME_ALIASES = {
  seawooddarave: ["seawoodsdarave"],
  seawoodsdarave: ["seawooddarave"],
  manasarovar: ["mansarovar"],
  mansarovar: ["manasarovar"],
};

function normalizeName(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase("en-IN")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

function locationNameVariants(value) {
  const name = String(value ?? "").trim();
  const variants = new Set([name]);
  const parentheses = name.match(/\(([^()]*)\)\s*$/);
  if (parentheses) {
    variants.add(name.slice(0, parentheses.index).trim());
    variants.add(parentheses[1].trim());
  }
  if (name.includes("/")) {
    for (const part of name.split("/")) variants.add(part.trim());
  }
  const monorailName = name.replace(/\s+stops\s*\(Monorail\)\s*$/i, "").trim();
  if (monorailName !== name) variants.add(monorailName);
  return [...variants].map(normalizeName).filter(Boolean);
}

function uniqueAreas(areas) {
  const seen = new Set();
  return (Array.isArray(areas) ? areas : []).filter((area) => {
    const name = String(area?.name ?? "").trim();
    const key = normalizeName(name);
    if (!name || !key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function activeAreaKeys(name) {
  const key = normalizeName(name);
  return new Set([key, ...(NAME_ALIASES[key] ?? [])]);
}

export function buildWhatsAppFlowAreaGroups(areas) {
  const unique = uniqueAreas(areas);
  const activeByName = new Map();
  for (const area of unique) {
    for (const key of activeAreaKeys(area.name)) {
      if (!activeByName.has(key)) activeByName.set(key, area);
    }
  }

  return LINE_DETAILS.map((line) => {
    const matched = new Map();
    for (const listedName of LINE_LOCATIONS[line.id].split("\n")) {
      for (const key of locationNameVariants(listedName)) {
        const area = activeByName.get(key);
        if (area) matched.set(normalizeName(area.name), area);
      }
    }
    return { ...line, areas: [...matched.values()] };
  });
}

export function getWhatsAppFlowAreaGroup(areas, groupId) {
  return buildWhatsAppFlowAreaGroups(areas)
    .find((group) => group.id === String(groupId ?? "").trim());
}

export function getWhatsAppFlowAreaGroupChoices() {
  return LINE_DETAILS.map(({ id, title }) => ({ id, title }));
}
