/** Jellyfin apps: the language and country lists the website's settings pages ask for. */

// [two-letter, bibliographic, terminology (only when different)]
const LANGUAGES: Array<[string, string, string?]> = [
  ['en', 'eng'], ['fr', 'fre', 'fra'], ['de', 'ger', 'deu'], ['es', 'spa'], ['it', 'ita'], ['ro', 'rum', 'ron'],
  ['pt', 'por'], ['nl', 'dut', 'nld'], ['sv', 'swe'], ['no', 'nor'], ['da', 'dan'], ['fi', 'fin'], ['pl', 'pol'],
  ['cs', 'cze', 'ces'], ['hu', 'hun'], ['el', 'gre', 'ell'], ['tr', 'tur'], ['ru', 'rus'], ['uk', 'ukr'],
  ['ar', 'ara'], ['he', 'heb'], ['hi', 'hin'], ['ja', 'jpn'], ['ko', 'kor'], ['zh', 'chi', 'zho'],
];

// [ISO 3166 alpha-2, alpha-3]
const COUNTRIES: Array<[string, string]> = [
  ['GB', 'GBR'], ['US', 'USA'], ['RO', 'ROU'], ['MD', 'MDA'], ['FR', 'FRA'], ['DE', 'DEU'], ['ES', 'ESP'], ['IT', 'ITA'],
  ['PT', 'PRT'], ['NL', 'NLD'], ['BE', 'BEL'], ['CH', 'CHE'], ['AT', 'AUT'], ['SE', 'SWE'], ['NO', 'NOR'], ['DK', 'DNK'],
  ['FI', 'FIN'], ['IE', 'IRL'], ['PL', 'POL'], ['CZ', 'CZE'], ['HU', 'HUN'], ['GR', 'GRC'], ['TR', 'TUR'], ['RU', 'RUS'],
  ['UA', 'UKR'], ['CA', 'CAN'], ['MX', 'MEX'], ['BR', 'BRA'], ['AR', 'ARG'], ['AU', 'AUS'], ['NZ', 'NZL'], ['JP', 'JPN'],
  ['KR', 'KOR'], ['CN', 'CHN'], ['IN', 'IND'], ['IL', 'ISR'], ['ZA', 'ZAF'], ['EG', 'EGY'], ['BG', 'BGR'], ['HR', 'HRV'],
];

export interface CultureDto {
  Name: string;
  DisplayName: string;
  TwoLetterISOLanguageName: string;
  ThreeLetterISOLanguageName: string;
  ThreeLetterISOLanguageNames: string[];
}
export interface CountryInfo {
  Name: string;
  DisplayName: string;
  TwoLetterISORegionName: string;
  ThreeLetterISORegionName: string;
}

export function cultures(): CultureDto[] {
  const names = new Intl.DisplayNames(['en'], { type: 'language' });
  return LANGUAGES.map(([two, bib, term]) => {
    const name = names.of(two) ?? two;
    return {
      Name: name, DisplayName: name, TwoLetterISOLanguageName: two, ThreeLetterISOLanguageName: bib,
      ThreeLetterISOLanguageNames: term ? [bib, term] : [bib],
    };
  }).sort((a, b) => a.Name.localeCompare(b.Name));
}

export function countries(): CountryInfo[] {
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  return COUNTRIES.map(([two, three]) => {
    const name = names.of(two) ?? two;
    return { Name: name, DisplayName: name, TwoLetterISORegionName: two, ThreeLetterISORegionName: three };
  }).sort((a, b) => a.Name.localeCompare(b.Name));
}
