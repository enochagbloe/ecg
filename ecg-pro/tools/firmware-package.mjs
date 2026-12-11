import { createHash, sign } from "node:crypto";
export function makeRelease(bytes, deviceId, version, privateKey) {
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(deviceId) || !Number.isSafeInteger(version) || version<1 || version>4294967295)throw Error("Invalid device or build version");
  if(bytes.length<256 || bytes.length>0x140000 || bytes[0]!==0xe9 || bytes.readUInt16LE(12)!==9)throw Error("Image must fit the existing ESP32-S3 application slot");
  const tag=Buffer.from(`GridLoRaOTA-build:${version}`),at=bytes.indexOf(tag),next=bytes[at+tag.length];
  if(at<0 || (next>=48 && next<=57))throw Error("Image build tag does not match the requested release");
  const sha256=createHash("sha256").update(bytes).digest("hex");
  const imagePath=`/api/v1/device/firmware/image/${deviceId}/${sha256}.bin`;
  const m={target:"esp32s3",maintenance:true,deviceId,version,size:bytes.length,sha256,imagePath};
  const canonical=`GridLoRaOTA1\nesp32s3\nmaintenance\n${deviceId}\n${version}\n${bytes.length}\n${sha256}\n${imagePath}\n`;
  return {...m,signature:sign("sha256",Buffer.from(canonical),privateKey).toString("hex")};
}
