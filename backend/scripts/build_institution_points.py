"""Rebuild internal school reference points from offline public data, never platform records.

Export CSV from https://query.wikidata.org/ (structured data, CC0):
SELECT ?id ?school ?label ?point ?precision WHERE {
  ?school wdt:P10472 ?id ; p:P625 ?s .
  ?s a wikibase:BestRank ; ps:P625 ?point ; psv:P625 ?value .
  ?value wikibase:geoPrecision ?precision ; wikibase:geoGlobe wd:Q2 .
  OPTIONAL { ?school rdfs:label ?label FILTER(lang(?label)="zh") }
}
Use china_province_full.geojson and china_province_city_full.geojson from
https://github.com/Supeset/China-GeoData/tree/5822c4c0a0bdfd73327f9454976c8661bfd6ad9f/geojson
only for containment checks. Review the output before replacing the shipped CSV.
"""
import argparse
from collections import Counter
import csv
import json
from pathlib import Path
import re
import sys


def in_ring(x, y, ring):
    """Odd number of edge crossings to the right of the point."""
    inside = False
    a, b = ring[-1]
    for u, v in ring:
        if (b > y) != (v > y) and x < (u - a) * (y - b) / (v - b) + a:
            inside = not inside
        a, b = u, v
    return inside


def contains(shape, x, y):
    if not shape:
        return False
    polygons = shape['coordinates']
    if shape['type'] == 'Polygon':
        polygons = [polygons]
    return any(in_ring(x, y, outer) and not any(in_ring(x, y, hole) for hole in holes)
               for outer, *holes in polygons)


def boundaries(path):
    return {f['properties']['name']: f['geometry']
            for f in json.loads(path.read_text(encoding='utf-8'))['features']}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('wikidata', type=Path)
    parser.add_argument('provinces', type=Path)
    parser.add_argument('cities', type=Path)
    args = parser.parse_args()
    provinces, cities = boundaries(args.provinces), boundaries(args.cities)
    catalog = Path(__file__).resolve().parents[1] / 'data' / 'official'
    with (catalog / 'institutions-regular-2026.csv').open(encoding='utf-8-sig', newline='') as f:
        schools = {s['code']: s for s in csv.DictReader(f)}
    with args.wikidata.open(encoding='utf-8-sig', newline='') as f:
        rows = list(csv.DictReader(f))
    for row in rows:
        lon, lat = row['point'].removeprefix('Point(').removesuffix(')').split()
        row['coords'] = round(float(lon), 6), round(float(lat), 6)
    duplicates = {key: Counter(r[key] for r in rows) for key in ('id', 'school', 'coords')}
    output = csv.writer(sys.stdout, lineterminator='\n')
    output.writerow(('code', 'name', 'province', 'longitude', 'latitude', 'wikidata'))
    for r in sorted(rows, key=lambda row: row['id']):
        school = schools.get(r['id'])
        if not school or school['name'] != r['label'] or not 0 < float(r['precision']) <= .001:
            continue
        if any(counts[r[key]] != 1 for key, counts in duplicates.items()):
            continue
        province, city = school['province'], school['city']
        x, y = r['coords']
        if not contains(provinces.get(province), x, y) or (city != province and not contains(cities.get(city), x, y)):
            continue
        entity = r['school'].rsplit('/', 1)[-1]
        if re.fullmatch(r'Q[0-9]+', entity):
            output.writerow((r['id'], r['label'], province, x, y, entity))


if __name__ == '__main__':
    main()
