import { writeFileSync, readFileSync, existsSync } from 'fs';
import { z } from 'zod';

export const AssetRightSchema = z.object({
  assetId: z.string(),
  assetType: z.enum(['video', 'image', 'audio', 'music']),
  sourceUrl: z.string(),
  provider: z.string(),
  license: z.string(),
  licenseNotes: z.string().optional(),
  attribution: z.string().optional(),
  downloadedAt: z.string(),
  usedInSegments: z.array(z.string()),
  localPath: z.string(),
  metadata: z.record(z.unknown()).optional(),
});

export type AssetRight = z.infer<typeof AssetRightSchema>;

export const RightsLedgerSchema = z.object({
  jobId: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  assets: z.array(AssetRightSchema),
});

export type RightsLedger = z.infer<typeof RightsLedgerSchema>;

export class RightsLedgerManager {
  private ledger: RightsLedger;
  private filePath: string;

  constructor(jobId: string, outputDir: string) {
    this.filePath = `${outputDir}/rights_ledger.json`;

    if (existsSync(this.filePath)) {
      const content = readFileSync(this.filePath, 'utf-8');
      this.ledger = RightsLedgerSchema.parse(JSON.parse(content));
    } else {
      this.ledger = {
        jobId,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        assets: [],
      };
    }
  }

  addAsset(asset: Omit<AssetRight, 'downloadedAt'>): void {
    const fullAsset: AssetRight = {
      ...asset,
      downloadedAt: new Date().toISOString(),
    };

    // Check for duplicate
    const existingIndex = this.ledger.assets.findIndex(
      a => a.assetId === asset.assetId
    );

    if (existingIndex >= 0) {
      // Merge used segments
      const existing = this.ledger.assets[existingIndex];
      existing.usedInSegments = [
        ...new Set([...existing.usedInSegments, ...asset.usedInSegments]),
      ];
    } else {
      this.ledger.assets.push(fullAsset);
    }

    this.ledger.updatedAt = new Date().toISOString();
  }

  getAsset(assetId: string): AssetRight | undefined {
    return this.ledger.assets.find(a => a.assetId === assetId);
  }

  getAllAssets(): AssetRight[] {
    return [...this.ledger.assets];
  }

  getAssetsByType(type: AssetRight['assetType']): AssetRight[] {
    return this.ledger.assets.filter(a => a.assetType === type);
  }

  getAssetsByProvider(provider: string): AssetRight[] {
    return this.ledger.assets.filter(a => a.provider === provider);
  }

  getAssetsForSegment(segmentId: string): AssetRight[] {
    return this.ledger.assets.filter(a =>
      a.usedInSegments.includes(segmentId)
    );
  }

  save(): void {
    writeFileSync(this.filePath, JSON.stringify(this.ledger, null, 2));
  }

  getLedger(): RightsLedger {
    return { ...this.ledger };
  }

  generateAttributionText(): string {
    const attributions: string[] = [];

    for (const asset of this.ledger.assets) {
      if (asset.attribution) {
        attributions.push(asset.attribution);
      } else {
        attributions.push(
          `${asset.assetType}: ${asset.provider} (${asset.license})`
        );
      }
    }

    return [...new Set(attributions)].join('\n');
  }

  validate(): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    for (const asset of this.ledger.assets) {
      if (!asset.sourceUrl) {
        errors.push(`Asset ${asset.assetId} missing source URL`);
      }
      if (!asset.license) {
        errors.push(`Asset ${asset.assetId} missing license information`);
      }
      if (asset.usedInSegments.length === 0) {
        errors.push(`Asset ${asset.assetId} not used in any segment`);
      }
    }

    return {
      valid: errors.length === 0,
      errors,
    };
  }
}

export function createRightsLedger(
  jobId: string,
  outputDir: string
): RightsLedgerManager {
  return new RightsLedgerManager(jobId, outputDir);
}
