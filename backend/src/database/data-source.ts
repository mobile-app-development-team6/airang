import 'reflect-metadata';
import { config } from 'dotenv';
import { DataSource } from 'typeorm';
import { databaseOptions } from './database.options.js';

config({ quiet: true });
export default new DataSource(databaseOptions(process.env));
