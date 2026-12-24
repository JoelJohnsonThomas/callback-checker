// Creates the tables. Run with: npm run db:setup
import { readFile } from "node:fs/promises";
import { db } from "../src/lib/db.ts";

const schema = await readFile(new URL("../db/schema.sql", import.meta.url), "utf8");
await db().query(schema);
await db().end();
console.log("Database tables are ready.");
