const LOCATION_NAMES = {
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

const GROUP_DETAILS = [
  { id: "central_line", title: "Central Line" },
  { id: "harbour_line", title: "Harbour Line" },
  { id: "western_line", title: "Western Line" },
];

function normalizeAreaName(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase("en-IN")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

function uniqueAreas(areas) {
  const seen = new Set();
  return (Array.isArray(areas) ? areas : []).filter((area) => {
    const name = String(area?.name ?? "").trim();
    const key = normalizeAreaName(name);
    if (!name || !key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function buildAreaGroupLookup() {
  const lookup = new Map();
  for (const group of GROUP_DETAILS) {
    for (const listedName of LOCATION_NAMES[group.id].split("\n").map((name) => name.trim())) {
      const variants = [listedName];
      const beforeParentheses = listedName.replace(/\s*\([^)]*\)\s*$/, "").trim();
      if (beforeParentheses !== listedName) variants.push(beforeParentheses);
      const beforeMonorail = listedName.replace(/\s+stops\s*\(Monorail\)\s*$/i, "").trim();
      if (beforeMonorail !== listedName) variants.push(beforeMonorail);
      for (const variant of variants) {
        const key = normalizeAreaName(variant);
        if (key && !lookup.has(key)) lookup.set(key, group.id);
      }
    }
  }

  const aliases = {
    csmt: "central_line",
    chhatrapatishivajimaharajterminus: "central_line",
    airoli: "harbour_line",
    seawoodsdarave: "harbour_line",
    mansarovar: "harbour_line",
    chakala: "western_line",
    jbnagar: "western_line",
    dnnagar: "western_line",
    bkc: "western_line",
  };
  for (const [name, groupId] of Object.entries(aliases)) {
    lookup.set(normalizeAreaName(name), groupId);
  }
  return lookup;
}

const AREA_GROUP_BY_NAME = buildAreaGroupLookup();

export function buildWhatsAppFlowAreaGroups(areas) {
  const grouped = new Map(GROUP_DETAILS.map((group) => [group.id, []]));
  const otherAreas = [];
  for (const area of uniqueAreas(areas)) {
    const groupId = AREA_GROUP_BY_NAME.get(normalizeAreaName(area.name));
    if (groupId) grouped.get(groupId).push(area);
    else otherAreas.push(area);
  }

  const result = GROUP_DETAILS
    .filter((group) => grouped.get(group.id).length > 0)
    .map((group) => ({
      ...group,
      areas: grouped.get(group.id),
      description: `${grouped.get(group.id).length} locations`,
    }));

  if (otherAreas.length > 0) {
    result.push({
      id: "other_locations",
      title: "Other locations",
      areas: otherAreas,
      description: `${otherAreas.length} locations`,
    });
  }

  return result;
}

export function getWhatsAppFlowAreaGroup(areas, groupId) {
  return buildWhatsAppFlowAreaGroups(areas)
    .find((group) => group.id === String(groupId ?? "").trim());
}

export function getWhatsAppFlowAreaGroupChoices(areas) {
  return buildWhatsAppFlowAreaGroups(areas).map(({ id, title, description }) => ({
    id,
    title,
    description,
  }));
}

