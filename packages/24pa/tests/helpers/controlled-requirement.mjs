import { understandWith } from '../../lib/requirement.js';
import { requirementFixture } from './requirement-fixtures.mjs';

export const understand = understandWith(async (_, input) => JSON.stringify(requirementFixture(JSON.parse(input))));
