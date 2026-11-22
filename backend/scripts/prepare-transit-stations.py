"""Convert the official KRIC XLSX into the checked-in station catalog (stdlib only).

Usage: python scripts/prepare-transit-stations.py downloaded.xlsx [output.json]
No credentials, downloads, geocoding, or coordinate guesses are performed here.
"""
import hashlib
import json
import math
from pathlib import Path
import re
import sys
import unicodedata
import xml.etree.ElementTree as ET
import zipfile

ROOT = Path(__file__).resolve().parents[1]
NS = {"x": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
DETAIL = "https://data.kric.go.kr/rips/M_01_01/detail.do?id=32"
DOWNLOAD = "https://data.kric.go.kr/rips/dataset/download.file?type=filedata&id=32&operation=1"


def text(value):
    return " ".join(unicodedata.normalize("NFC", value or "").split())


def read_rows(path):
    with zipfile.ZipFile(path) as book:
        strings = []
        if "xl/sharedStrings.xml" in book.namelist():
            strings = ["".join(e.itertext()) for e in ET.fromstring(book.read("xl/sharedStrings.xml")).findall("x:si", NS)]
        sheet = ET.fromstring(book.read("xl/worksheets/sheet1.xml"))
        rows = []
        for row in sheet.findall(".//x:row", NS):
            cells = {}
            for cell in row.findall("x:c", NS):
                column = re.sub(r"\d", "", cell.attrib["r"])
                value = cell.find("x:v", NS)
                raw = value.text if value is not None else "".join(cell.itertext())
                cells[column] = strings[int(raw)] if cell.get("t") == "s" else (raw or "")
            if any(cells.values()):
                rows.append(cells)
        expected = {"A": "역번호", "B": "역사명", "C": "노선번호", "D": "노선명", "J": "역위도", "K": "역경도"}
        if not rows or any(text(rows[0].get(k)) != v for k, v in expected.items()):
            raise ValueError("Unexpected official workbook headers; review the source before importing")
        return rows[1:]


def build(rows, raw_sha):
    entries = {}
    for index, row in enumerate(rows, start=2):
        code, line_code, line, name = (text(row.get(k)) for k in ("A", "C", "D", "B"))
        if not all((code, line_code, line, name)):
            raise ValueError(f"Missing identity at workbook row {index}")
        latitude, longitude = float(row["J"]), float(row["K"])
        if not (math.isfinite(latitude) and math.isfinite(longitude) and -90 <= latitude <= 90 and -180 <= longitude <= 180):
            raise ValueError(f"Invalid coordinates at workbook row {index}")
        # Line code alone is not unique in the official file: distinct line
        # names can share a code. Names/coordinates of the station are NOT ID inputs.
        identity = [line_code, code, line]
        digest = hashlib.sha256(json.dumps(identity, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()[:24]
        station_id = "krrail:" + digest
        entry = entries.get(station_id)
        if entry:
            if [entry["sourceLineCode"], entry["sourceStationCode"], entry["line"]] != identity:
                raise ValueError("Station identity hash collision")
            if (entry["latitude"], entry["longitude"]) != (latitude, longitude):
                raise ValueError(f"Conflicting coordinates for {station_id}; do not choose one silently")
        else:
            entry = entries[station_id] = {"id": station_id, "line": line, "latitude": latitude, "longitude": longitude,
                "sourceLineCode": line_code, "sourceStationCode": code, "aliases": [], "sourceReferenceDates": []}
        if name not in entry["aliases"]:
            entry["aliases"].append(name)
        date_value = text(row.get("O"))
        if date_value and date_value not in entry["sourceReferenceDates"]:
            entry["sourceReferenceDates"].append(date_value)
    for entry in entries.values():
        entry["aliases"].sort()
        entry["name"] = sorted(entry["aliases"], key=lambda name: (-len(name), name))[0]
        entry["sourceReferenceDates"].sort()
    return {"schemaVersion": 1, "snapshot": "kric-2026-06-30", "source": {
        "provider": "국가철도공단 철도산업정보센터 / 전국 도시철도 운영기관",
        "dataset": "표준데이터 역사정보(전체 기관) / 전체_도시철도역사정보_20260630",
        "url": DETAIL, "downloadUrl": DOWNLOAD,
        "licenseUrl": "https://www.data.go.kr/data/15013205/standard.do",
        "licenseDescription": "공공데이터포털 표시: 무료, 이용허락범위 제한 없음. 원 출처 명시.",
        "retrievedOn": "2026-11-22", "sha256": raw_sha,
        "coordinateDescription": "원본 역위도·역경도(지리 좌표)를 그대로 보존하여 카카오맵 WGS84 입력에 사용; 입구 좌표를 보장하지 않음",
        "sourceRowCount": len(rows), "stationCount": len(entries), "duplicateRowsMerged": len(rows) - len(entries),
        "limitations": "원본 기준일은 행마다 다름. 최신 개통·폐역·역명 변경을 실시간 확인하지 않음. 원본의 비표준 날짜 문자열도 보존."},
        "stations": sorted(entries.values(), key=lambda entry: entry["id"])}


def main():
    source = Path(sys.argv[1])
    target = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "data/transit/stations-kric-20260630.json"
    result = build(read_rows(source), hashlib.sha256(source.read_bytes()).hexdigest())
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"sourceRows": result["source"]["sourceRowCount"], "stations": len(result["stations"]), "mergedDuplicates": result["source"]["duplicateRowsMerged"]}))


if __name__ == "__main__":
    main()
