import { openDatabase } from './database.js';

openDatabase().close();
console.log('GoCreate database is ready.');
