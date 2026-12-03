const { getPublicPath } = require("../app/utils/paths");
const { seedBuiltinPhotos } = require("../app/utils/builtinPhotos");

const targetDir = getPublicPath("imgs", "screensavers");
const { seeded, existingCount } = seedBuiltinPhotos(targetDir);
if (seeded.length > 0) {
  console.log(`Seeded ${seeded.length} built-in photos into ${targetDir}: ${seeded.join(", ")}`);
} else {
  console.log(`Built-in photos already present in ${targetDir} (${existingCount} files).`);
}
