export interface IUploadProvider {
  uploadSimple(path: string): Promise<string>;
  uploadFile(file: Express.Multer.File): Promise<any>;
  uploadCaptions(vtt: string): Promise<string>;
  removeFile(filePath: string): Promise<void>;
}
