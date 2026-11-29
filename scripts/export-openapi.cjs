require('dotenv').config();
const { writeFile } = require('fs/promises');
const { DocumentBuilder, SwaggerModule } = require('@nestjs/swagger');
const { createApp } = require('../dist/main');
async function run() {
  const app = await createApp();
  try {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('Central Website Management')
        .setVersion('1.0')
        .addBearerAuth()
        .build(),
    );
    await writeFile('openapi.json', JSON.stringify(document, null, 2));
  } finally {
    await app.close();
  }
}
run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
