import { MongoClient } from 'mongodb';
import { redactError, redactMongoUri, uriHasUser } from './mongoUri';

async function closeQuietly(client: MongoClient): Promise<void> {
  try {
    await client.close();
  } catch (closeError) {
    console.error('Failed to close MongoDB client after connect error:', closeError);
  }
}

/** `MONGODB_URI` as given. An Atlas URI includes the database user and password. */
export interface MongoSettings {
  uri: string;
  db: string;
}

/** A connected client. A failed connect is logged and thrown with the password hidden. */
export async function connectMongo(mongo: MongoSettings): Promise<MongoClient> {
  let client: MongoClient | undefined;
  try {
    client = new MongoClient(mongo.uri);
    await client.connect();
    return client;
  } catch (error) {
    const redacted = redactError(error, mongo.uri);
    const hint = uriHasUser(mongo.uri) ? '' : ' Start local MongoDB and retry.';
    console.error(
      `Cannot connect to MongoDB at ${redactMongoUri(mongo.uri)} (database "${mongo.db}").${hint}`,
      redacted,
    );
    if (client) await closeQuietly(client);
    throw redacted;
  }
}
