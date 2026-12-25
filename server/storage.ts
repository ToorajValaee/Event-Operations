import fs from 'fs';
import path from 'path';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';

const safeKey = (key: string) => /^[a-zA-Z0-9._-]{1,200}$/.test(key) && key !== '.' && key !== '..';
type StoredFile = {buffer:Buffer;mimeType:string};

class StorageService {
  private s3Client: S3Client | null = null;
  private bucket = process.env.MINIO_BUCKET || 'eventops-uploads';

  constructor() {
    const endpoint = process.env.MINIO_ENDPOINT;
    const accessKey = process.env.MINIO_ACCESS_KEY;
    const secretKey = process.env.MINIO_SECRET_KEY;
    if (endpoint && accessKey && secretKey) {
      this.s3Client = new S3Client({
        endpoint, region:process.env.MINIO_REGION || 'us-east-1',
        credentials:{accessKeyId:accessKey,secretAccessKey:secretKey}, forcePathStyle:true,
      });
    }
  }

  private writeLocal(dir: string, key: string, buffer: Buffer, mimeType: string) {
    if (!safeKey(key)) throw new Error('Invalid storage key');
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    fs.writeFileSync(path.join(dir,key),buffer,{mode:0o600,flag:'wx'});
    fs.writeFileSync(path.join(dir,key+'.json'),JSON.stringify({mimeType}),{mode:0o600,flag:'wx'});
  }

  private readLocal(dir: string, key: string): StoredFile | null {
    if (!safeKey(key)) return null;
    const file = path.join(dir,key);
    if (!fs.existsSync(file) || !fs.existsSync(file+'.json')) return null;
    const mimeType = JSON.parse(fs.readFileSync(file+'.json','utf8')).mimeType;
    return {buffer:fs.readFileSync(file),mimeType};
  }

  public async upload(key: string, buffer: Buffer, mimeType: string): Promise<string> {
    if (!safeKey(key)) throw new Error('Invalid storage key');
    if (this.s3Client) {
      try {
        await this.s3Client.send(new PutObjectCommand({Bucket:this.bucket,Key:key,Body:buffer,ContentType:mimeType}));
        // Serve via the application rather than exposing internal endpoints or requiring public bucket access.
        return '/api/files/' + encodeURIComponent(key);
      } catch {
        console.warn('Object storage upload failed; using persistent local storage');
      }
    }
    this.writeLocal(path.join(process.cwd(),'data','uploads'),key,buffer,mimeType);
    return '/api/files/' + encodeURIComponent(key);
  }

  public async getFile(key: string): Promise<StoredFile | null> {
    if (!safeKey(key)) return null;
    const local = this.readLocal(path.join(process.cwd(),'data','uploads'),key);
    if (local) return local;
    if (this.s3Client) {
      try {
        const res = await this.s3Client.send(new GetObjectCommand({Bucket:this.bucket,Key:key}));
        if (res.Body) return {buffer:Buffer.from(await res.Body.transformToByteArray()),mimeType:res.ContentType || 'application/octet-stream'};
      } catch (e) {
        const err = e as {name?:string;$metadata?:{httpStatusCode?:number}};
        if (err.name==='NoSuchKey' || err.$metadata?.httpStatusCode===404) return null;
        throw e;
      }
    }
    return null;
  }

  // Private business documents deliberately bypass any existing public S3 bucket.
  public uploadPrivate(owner: string, key: string, buffer: Buffer, mimeType: string): string {
    if (!safeKey(owner)) throw new Error('Invalid owner');
    this.writeLocal(path.join(process.cwd(),'data','private-uploads',owner),key,buffer,mimeType);
    return '/api/private-files/'+encodeURIComponent(owner)+'/'+encodeURIComponent(key);
  }
  public hasPrivate(owner:string,key:string): boolean {
    if (!safeKey(owner) || !safeKey(key)) return false;
    const file=path.join(process.cwd(),'data','private-uploads',owner,key);
    return fs.existsSync(file) && fs.existsSync(file+'.json');
  }
  public getPrivate(owner: string, key: string): StoredFile | null {
    if (!safeKey(owner)) return null;
    return this.readLocal(path.join(process.cwd(),'data','private-uploads',owner),key);
  }
}

export const storage = new StorageService();
