import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { DataSource } from 'typeorm';

type ResearchRow = Record<string, unknown>;
export interface PlaceDataset {
  datasetKey: string;
  checkedOn: string;
  inputs: { name: string; sha256: string }[];
  places: ResearchRow[];
  exclusions: ResearchRow[];
}
const namespace = Buffer.from('a759f57265f54cdca7c89a63ac59930e', 'hex');
export function placeResearchId(datasetKey: string, researchId: string) {
  const bytes = createHash('sha1')
    .update(namespace)
    .update(`${datasetKey}:${researchId}`)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 80;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
const text = (row: ResearchRow, key: string): string | null => {
  const value = row[key];
  return typeof value === 'string' && value.trim() ? value : null;
};
const number = (row: ResearchRow, key: string): number | null => {
  const value = row[key];
  if (value === null || value === undefined || value === '') return null;
  if (
    (typeof value !== 'string' && typeof value !== 'number') ||
    !Number.isFinite(Number(value))
  )
    throw new Error(`Invalid research number: ${key}`);
  return Number(value);
};
function validate(dataset: PlaceDataset) {
  if (
    dataset.datasetKey !== 'dongjak-research' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(dataset.checkedOn) ||
    !Array.isArray(dataset.places) ||
    !dataset.places.length ||
    !Array.isArray(dataset.exclusions)
  )
    throw new Error('Invalid place dataset');
  const ids = new Set<string>();
  for (const row of dataset.places) {
    const id = text(row, 'place_id');
    if (
      !id ||
      !/^[A-Z0-9]+$/.test(id) ||
      ids.has(id) ||
      !text(row, 'name') ||
      !text(row, 'intro_short')
    )
      throw new Error('Invalid/duplicate research identity or description');
    ids.add(id);
    const lat = number(row, 'latitude'),
      lon = number(row, 'longitude');
    if (
      (lat === null) !== (lon === null) ||
      (lat !== null && (lat < -90 || lat > 90 || lon! < -180 || lon! > 180))
    )
      throw new Error('Invalid research coordinate pair');
    if (row.review_required !== 'true' && row.review_required !== 'false')
      throw new Error('Invalid review flag');
  }
  if (
    /jsessionid|sb_secret_|-----BEGIN .*PRIVATE KEY/.test(
      JSON.stringify(dataset),
    )
  )
    throw new Error('Dataset contains a session identifier or credential');
}
export function readPlaceDataset(): PlaceDataset {
  const dataset = JSON.parse(
    readFileSync(
      new URL('../../data/places/dongjak-2026-11-18.json', import.meta.url),
      'utf8',
    ),
  ) as PlaceDataset;
  validate(dataset);
  return dataset;
}
export function projectPlace(dataset: PlaceDataset, row: ResearchRow) {
  const address = text(row, 'address');
  const latitude = number(row, 'latitude');
  const longitude = number(row, 'longitude');
  const published =
    text(row, 'list_publication_status') ===
      '조건부(이름·소재지·소개 표시; 운영중 배지 금지)' &&
    text(row, 'detail_publication_status') ===
      '조건부(확인 필드와 미확인 표시 분리)' &&
    !!address;
  return {
    id: placeResearchId(dataset.datasetKey, String(row.place_id)),
    title: String(row.name),
    description: String(row.intro_short),
    published,
    neighborhood:
      address?.match(/\(([가-힣0-9]+동)\)/)?.[1] ??
      address?.match(/동작구 ([가-힣0-9]+동)(?:\s|$)/)?.[1] ??
      null,
    details: {
      researchId: row.place_id,
      category: row.category,
      subcategory: row.subcategory,
      address,
      addressSourceUrl: row.address_source_url,
      parentResearchId: row.parent_place_id,
      relationshipType: row.relationship_type,
      sameBuildingResearchIds: row.same_building_place_ids_json,
      location:
        latitude === null
          ? null
          : {
              latitude,
              longitude,
              coordinateSystem: 'WGS84',
              pointType: row.coordinate_point_type,
              provider: row.coordinate_provider,
              sourceUrl: row.coordinate_source_url,
              checkedOn: row.coordinate_checked_on,
              license: row.coordinate_reuse_license,
              licenseUrl: row.coordinate_reuse_policy_url,
              attribution: '© OpenStreetMap contributors',
              entranceVerified: false,
            },
      indoorOutdoor: row.indoor_outdoor,
      openingHours: row.opening_hours,
      hoursScope: row.hours_scope,
      hoursSourceUrl: row.hours_source_url,
      closedDays: row.closed_days,
      closedDaysSourceUrl: row.closed_days_source_url,
      fees: {
        description: row.fee_text,
        childKrw: number(row, 'fee_krw_child'),
        guardianKrw: number(row, 'fee_krw_guardian'),
        scope: row.fee_scope,
        sourceUrl: row.fee_source_url,
        discounts: row.discount_conditions,
      },
      reservation: {
        policy: row.reservation_required,
        notes: row.reservation_notes,
        url: row.reservation_url,
        opens: row.reservation_open_rule,
      },
      eligibility: {
        admissionRule: row.admission_age_rule,
        admissionBasis: row.admission_age_basis,
        programRule: row.program_age_rule,
        programBasis: row.program_age_basis,
        guardianCondition: row.guardian_condition,
        residencyCondition: row.residency_condition,
        membershipCondition: row.membership_condition,
        sourceUrl: row.eligibility_source_url,
      },
      sessions: row.sessions_json,
      officialDurationsByScope: row.official_duration_by_scope_json,
      durationSourceUrl: row.official_duration_source_url,
      scheduledClosures: row.scheduled_closures_json,
      familyVisitInfo: row.family_visit_info,
      familyInfoSourceUrl: row.family_info_source_url,
      operatingConditions: row.operating_conditions,
      officialUrl: row.official_url,
      checkedOn: dataset.checkedOn,
      verification: {
        reviewRequired: row.review_required === 'true',
        operatingStatus: row.operating_status,
        noticeReviewScope: row.notice_review_scope,
        limitations: row.list_detail_blockers,
        liveStatusVerified: false,
      },
      // Birth-year, schooling/residency/guardian rules require a dedicated eligibility evaluator.
      // A textual conditional assessment must never become an automatic recommendation approval.
      recommendation: {
        automaticEligible: false,
        reason: 'ADMISSION_RULE_REVIEW_REQUIRED',
        ageAssessment: row.age_recommendation_status,
        timeAssessment: row.time_recommendation_status,
        limitations: row.age_time_blockers,
      },
    },
    researchId: String(row.place_id),
    raw: row,
    reviewRequired: row.review_required === 'true',
  };
}
export async function importPlaceResearch(
  source: DataSource,
  dataset = readPlaceDataset(),
) {
  validate(dataset);
  const payload = JSON.stringify(dataset);
  const hash = createHash('sha256').update(payload).digest('hex');
  return source.transaction(async (manager) => {
    await manager.query('SELECT pg_advisory_xact_lock(1794480000,110)');
    if (
      (
        await manager.query(
          'SELECT id FROM place_research_imports WHERE content_sha256=$1',
          [hash],
        )
      ).length
    )
      return {
        applied: false,
        places: dataset.places.length,
        published: dataset.places.filter(
          (row) => projectPlace(dataset, row).published,
        ).length,
      };
    const rows = dataset.places.map((row) => projectPlace(dataset, row));
    const collisions = await manager.query(
      `SELECT id FROM catalog_items WHERE id=ANY($1::uuid[]) AND (kind<>'place' OR source NOT LIKE 'AIRANG Dongjak research%')`,
      [rows.map((row) => row.id)],
    );
    if (collisions.length)
      throw new Error(
        'Research import would overwrite unrelated catalog content',
      );
    const importId = randomUUID();
    await manager.query(
      `INSERT INTO place_research_imports(id,dataset_key,content_sha256,checked_on,payload) VALUES($1,$2,$3,$4,$5::jsonb)`,
      [importId, dataset.datasetKey, hash, dataset.checkedOn, payload],
    );
    await manager.query(
      `INSERT INTO catalog_items(id,kind,title,description,min_age_months,max_age_months,duration_minutes,required_supplies,neighborhood,details,source,development_only,published)
      SELECT id,'place',title,description,NULL,NULL,NULL,'{}'::text[],neighborhood,details,$2,false,published
      FROM jsonb_to_recordset($1::jsonb) AS r(id uuid,title text,description text,neighborhood text,details jsonb,published boolean)
      ON CONFLICT(id) DO UPDATE SET title=excluded.title,description=excluded.description,min_age_months=NULL,max_age_months=NULL,duration_minutes=NULL,neighborhood=excluded.neighborhood,details=excluded.details,source=excluded.source,development_only=false,published=excluded.published,updated_at=now()`,
      [
        JSON.stringify(
          rows.map(
            ({ id, title, description, neighborhood, details, published }) => ({
              id,
              title,
              description,
              neighborhood,
              details,
              published,
            }),
          ),
        ),
        `AIRANG Dongjak research ${dataset.checkedOn}`,
      ],
    );
    await manager.query(
      `INSERT INTO place_research_records(id,dataset_key,research_id,import_id,review_required,raw)
      SELECT id,$2,"researchId",$3,"reviewRequired",raw FROM jsonb_to_recordset($1::jsonb) AS r(id uuid,"researchId" text,"reviewRequired" boolean,raw jsonb)
      ON CONFLICT(id) DO UPDATE SET import_id=excluded.import_id,review_required=excluded.review_required,raw=excluded.raw`,
      [
        JSON.stringify(
          rows.map(({ id, researchId, reviewRequired, raw }) => ({
            id,
            researchId,
            reviewRequired,
            raw,
          })),
        ),
        dataset.datasetKey,
        importId,
      ],
    );
    // A later dataset can withdraw a previously imported place without deleting history or user records.
    await manager.query(
      `UPDATE catalog_items SET published=false,updated_at=now() WHERE id IN
      (SELECT id FROM place_research_records WHERE dataset_key=$1) AND NOT(id=ANY($2::uuid[]))`,
      [dataset.datasetKey, rows.map((row) => row.id)],
    );
    return {
      applied: true,
      places: rows.length,
      published: rows.filter((row) => row.published).length,
    };
  });
}
