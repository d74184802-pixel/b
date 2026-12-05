import {v2 as cloudinary} from "cloudinary";
import {RechargeError} from "./recharge.service";
export function cloud(){
  const name=process.env.CLOUDINARY_CLOUD_NAME ?? process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  const key=process.env.CLOUDINARY_API_KEY ?? process.env.NEXT_PUBLIC_CLOUDINARY_API_KEY;
  cloudinary.config({secure:true,...(name && {cloud_name:name}),
    ...(key && {api_key:key}),
    ...(process.env.CLOUDINARY_API_SECRET && {api_secret:process.env.CLOUDINARY_API_SECRET})});
  const cfg=cloudinary.config();
  if(!cfg.cloud_name||!cfg.api_key||!cfg.api_secret)throw new RechargeError(503,"Cloudinary is not configured on the server");
  return cloudinary.uploader;
}
