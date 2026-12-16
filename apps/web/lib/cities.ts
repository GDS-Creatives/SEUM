/**
 * City list with English + Arabic (MSA) names and airport IATA codes.
 * The data lives in @seum/shared so the API and the web form generate
 * identical auto legs (including airport buffers) from the same mapping.
 */
export { CITIES, SAUDI_CITIES, cityLabel, findCity } from "@seum/shared";
export type { City } from "@seum/shared";
