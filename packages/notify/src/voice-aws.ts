import { PollyClient, SynthesizeSpeechCommand } from '@aws-sdk/client-polly';
import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { VoiceDeps } from './voice.js';

/** Kajal (neural) sounds most natural in Hindi; Aditi (standard) is the fallback and must be told hi-IN. */
const VOICES = [
  { VoiceId: 'Kajal', Engine: 'neural' },
  { VoiceId: 'Aditi', Engine: 'standard' },
] as const;

export function awsVoiceDeps(
  bucket: string,
  polly = new PollyClient({}),
  s3 = new S3Client({}),
): VoiceDeps {
  return {
    async exists(key) {
      try {
        await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return true;
      } catch (e) {
        const name = (e as Error).name;
        if (name === 'NotFound' || name === 'NoSuchKey') return false;
        throw e;
      }
    },
    async synthesize(text, format) {
      let last: unknown;
      for (const v of VOICES) {
        try {
          const out = await polly.send(
            new SynthesizeSpeechCommand({
              Text: text,
              OutputFormat: format,
              ...(format === 'ogg_opus' && { SampleRate: '48000' }), // the only valid rate for ogg_opus
              LanguageCode: 'hi-IN',
              VoiceId: v.VoiceId,
              Engine: v.Engine,
            }),
          );
          return await out.AudioStream!.transformToByteArray();
        } catch (e) {
          last = e;
          console.warn(
            JSON.stringify({
              msg: 'polly_voice_failed',
              voice: v.VoiceId,
              error: (e as Error).message,
            }),
          );
        }
      }
      throw last;
    },
    async put(key, body, contentType) {
      // Twilio checks the Content-Type when it fetches media, so it must be exact.
      await s3.send(
        new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }),
      );
    },
  };
}

/** Short-lived link to a voice note (Twilio media fetch, journey page player). */
export function voiceUrl(
  bucket: string,
  key: string,
  seconds = 3600,
  s3 = new S3Client({}),
): Promise<string> {
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), {
    expiresIn: seconds,
  });
}
