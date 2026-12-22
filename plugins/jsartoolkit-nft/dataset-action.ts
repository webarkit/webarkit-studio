/**
 * The assets panel's "Generate NFT dataset…" (#221). The work is in dataset-generator.ts, loaded when it is used.
 *
 * Its form has the two settings of the generator that work and that an author can judge. Of the others in its 0.4.0
 * build, `-leveli` changes nothing, and `-max_thresh` and `-feature_density` are misread.
 */
import type { AssetAction } from '@webarkit/studio-plugin-api';

export const generateDatasetAction: AssetAction = {
  label: 'Generate NFT dataset…',
  kind: 'nftDataset',
  extensions: ['jpg', 'jpeg', 'png'],
  params: {
    // Whole, and at most 65535: the generator holds it in 16 bits in the .iset, but takes it as it is in the other two.
    dpi: { kind: 'number', label: 'Resolution (dpi)', default: 150, min: 1, max: 65535, step: 1 },
    level: { kind: 'select', label: 'Tracking points', default: '2', options: { 'Level 0 (fewest)': '0', 'Level 1': '1', 'Level 2': '2', 'Level 3': '3', 'Level 4 (most)': '4' } },
  },
  prepare: async (file) => (await import('./dataset-generator')).prepareImage(file),
  run: async (file, run) => (await import('./dataset-generator')).generateDataset(file, run),
};
