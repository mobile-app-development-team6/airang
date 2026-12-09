import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';
@Entity('catalog_items')
export class CatalogItem {
  @PrimaryColumn({ type: 'uuid' }) id: string;
  @Column({ type: 'varchar', length: 10 }) kind: 'play' | 'story' | 'place';
  @Column({ type: 'varchar', length: 120 }) title: string;
  @Column({ type: 'text' }) description: string;
  @Column({ name: 'min_age_months', type: 'smallint', nullable: true })
  minAgeMonths: number | null;
  @Column({ name: 'max_age_months', type: 'smallint', nullable: true })
  maxAgeMonths: number | null;
  @Column({ name: 'duration_minutes', type: 'smallint', nullable: true })
  durationMinutes: number | null;
  @Column({ name: 'required_supplies', type: 'text', array: true })
  requiredSupplies: string[];
  @Column({ type: 'varchar', length: 80, nullable: true }) neighborhood:
    string | null;
  @Column({ type: 'jsonb' }) details: Record<string, unknown>;
  @Column({ type: 'varchar', length: 120 }) source: string;
  @Column({ name: 'development_only', type: 'boolean', default: true })
  developmentOnly: boolean;
  @Column({ type: 'boolean', default: false }) published: boolean;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
