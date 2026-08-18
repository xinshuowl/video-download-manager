import { config } from '../config';
import { ImmediateConcurrencyLimiter } from './concurrencyLimiter';

/** Shared by interactive parsing and task metadata refreshes. */
export const parseConcurrencyLimiter = new ImmediateConcurrencyLimiter(config.maxParseConcurrent);
