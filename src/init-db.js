import { openDatabase } from './database.js';

openDatabase().close();
console.log('GoChat database is ready at data/gochat.sqlite');
