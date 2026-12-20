import { loadStaticData } from '../dataLoader.js';
import { createDynamoStoreFromEnv } from '../dynamoStore.js';

async function main() {
  const staticData = loadStaticData();
  const store = createDynamoStoreFromEnv();
  await store.putTimetableItems(staticData.timetable);
  console.log(
    `Seeded ${staticData.timetable.length} synthetic timetable items into ${process.env.TIMETABLE_TABLE ?? 'FogTimetable'}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
