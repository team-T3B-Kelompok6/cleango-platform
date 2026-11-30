import { database } from '../config/database.js';

export const pool = database.$client;
