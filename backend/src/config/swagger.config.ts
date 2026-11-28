import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import basicAuth from 'express-basic-auth';

export function setupSwagger(app: INestApplication): void {
  const swaggerUser = process.env.SWAGGER_USER || 'admin';
  const swaggerPassword = process.env.SWAGGER_PASSWORD || 'admin';

  app.use(
    ['/api/swagger-ui'],
    basicAuth({
      users: { [swaggerUser]: swaggerPassword },
      challenge: true,
      realm: 'Swagger UI',
    }),
  );

  const config = new DocumentBuilder()
    .setTitle('Room Booking API')
    .setDescription('Room booking and management service.')
    .setVersion('1.0.0')
    .addServer('/', 'Current host')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        name: 'Authorization',
        description:
          'JWT access token only (without "Bearer " prefix). Swagger adds Bearer automatically.',
        in: 'header',
      },
      'bearerAuth',
    )
    .addSecurityRequirements('bearerAuth')
    .build();

  const document = SwaggerModule.createDocument(app, config);

  SwaggerModule.setup('api/swagger-ui', app, document, {
    jsonDocumentUrl: 'api-json',
    swaggerOptions: {
      persistAuthorization: true,
    },
  });
}
