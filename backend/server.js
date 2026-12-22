import "dotenv/config";
import express from "express";
import cors from "cors";
import mongoose from "mongoose";
import crypto from "node:crypto";
import validator from "validator";
import { rateLimit } from "express-rate-limit";

const app=express();
app.set("trust proxy",1);
app.use(cors({origin:process.env.CLIENT_URL||"http://localhost:5173"}));
app.use(express.json({limit:"10kb"}));

const linkSchema=new mongoose.Schema({
  code:{type:String,required:true,unique:true},
  longUrl:{type:String,required:true},
  normalizedUrl:{type:String,required:true},
  ownerId:{type:String,required:true},
  clicks:{type:Number,default:0,min:0},
  expiresAt:{type:Date,default:null}
},{timestamps:true});
linkSchema.index({ownerId:1,normalizedUrl:1},{unique:true});
const Link=mongoose.model("Link",linkSchema);

const createLimiter=rateLimit({windowMs:15*60*1000,limit:30,standardHeaders:"draft-7",legacyHeaders:false,message:{message:"Too many links created. Try again later."}});
app.use("/api/links",(req,res,next)=>req.method==="POST"?createLimiter(req,res,next):next());
app.get("/api/health",(req,res)=>res.json({status:"ok"}));

const ALIAS=/^[a-zA-Z0-9_-]{3,30}$/;
const makeCode=()=>crypto.randomBytes(5).toString("base64url");
const output=(doc,req)=>({code:doc.code,shortUrl:`${(process.env.BASE_URL||`${req.protocol}://${req.get("host")}`).replace(/\/$/,"")}/${doc.code}`,longUrl:doc.longUrl,clicks:doc.clicks,expiresAt:doc.expiresAt,createdAt:doc.createdAt});

app.post("/api/links",async(req,res,next)=>{
  try{
    const {longUrl,ownerId,customAlias,expiresAt}=req.body;
    if(typeof longUrl!=="string"||!validator.isURL(longUrl,{protocols:["http","https"],require_protocol:true,require_valid_protocol:true}))
      return res.status(400).json({message:"Enter a valid HTTP or HTTPS URL."});
    if(typeof ownerId!=="string"||ownerId.length<8||ownerId.length>100)
      return res.status(400).json({message:"A valid browser owner ID is required."});
    const parsed=new URL(longUrl);
    const normalizedUrl=parsed.toString();
    if(expiresAt&&(!Number.isFinite(Date.parse(expiresAt))||new Date(expiresAt)<=new Date()))
      return res.status(400).json({message:"Expiration must be a future date."});
    const duplicate=await Link.findOne({ownerId,normalizedUrl});
    if(duplicate)return res.json({...output(duplicate,req),reused:true});
    let code;
    if(customAlias){
      if(typeof customAlias!=="string"||!ALIAS.test(customAlias))
        return res.status(400).json({message:"Alias must be 3–30 letters, numbers, hyphens or underscores."});
      if(await Link.exists({code:customAlias}))return res.status(409).json({message:"That alias is already in use."});
      code=customAlias;
    }else{
      for(let i=0;i<5;i++){const candidate=makeCode();if(!await Link.exists({code:candidate})){code=candidate;break;}}
      if(!code)return res.status(503).json({message:"Could not generate a unique code. Try again."});
    }
    try{
      const doc=await Link.create({code,longUrl:parsed.toString(),normalizedUrl,ownerId,expiresAt:expiresAt?new Date(expiresAt):null});
      return res.status(201).json({...output(doc,req),reused:false});
    }catch(error){
      if(error.code===11000){
        const same=await Link.findOne({ownerId,normalizedUrl});
        if(same)return res.json({...output(same,req),reused:true});
        if(customAlias)return res.status(409).json({message:"That alias is already in use."});
      }
      throw error;
    }
  }catch(error){next(error);}
});

app.get("/api/links",async(req,res,next)=>{
  try{
    const {ownerId}=req.query;
    if(typeof ownerId!=="string"||ownerId.length<8)return res.status(400).json({message:"A valid browser owner ID is required."});
    const docs=await Link.find({ownerId}).sort({createdAt:-1}).lean();
    res.json(docs.map(doc=>output(doc,req)));
  }catch(error){next(error);}
});

app.get("/api/links/:code/stats",async(req,res,next)=>{
  try{
    const doc=await Link.findOne({code:req.params.code}).lean();
    if(!doc)return res.status(404).json({message:"Short link not found."});
    res.json({...output(doc,req),isExpired:Boolean(doc.expiresAt&&doc.expiresAt<=new Date())});
  }catch(error){next(error);}
});

app.delete("/api/links/:code",async(req,res,next)=>{
  try{
    const {ownerId}=req.query;
    if(typeof ownerId!=="string"||ownerId.length<8)return res.status(400).json({message:"A valid browser owner ID is required."});
    const deleted=await Link.findOneAndDelete({code:req.params.code,ownerId});
    if(!deleted)return res.status(404).json({message:"Link not found."});
    res.status(204).end();
  }catch(error){next(error);}
});

app.get("/:code",async(req,res,next)=>{
  try{
    const doc=await Link.findOneAndUpdate(
      {code:req.params.code,$or:[{expiresAt:null},{expiresAt:{$gt:new Date()}}]},
      {$inc:{clicks:1}},{new:true}
    );
    if(!doc){
      const expired=await Link.exists({code:req.params.code,expiresAt:{$ne:null,$lte:new Date()}});
      return res.status(expired?410:404).send(expired?"This short link has expired.":"Short link not found.");
    }
    res.redirect(302,doc.longUrl);
  }catch(error){next(error);}
});

app.use((req,res)=>res.status(404).json({message:"Route not found."}));
app.use((error,req,res,next)=>{console.error(error);res.status(500).json({message:"Something went wrong on the server."});});

const port=process.env.PORT||5000;
mongoose.connect(process.env.MONGODB_URI)
  .then(()=>app.listen(port,()=>console.log(`Shortly API listening on ${port}`)))
  .catch(error=>{console.error("MongoDB connection failed:",error.message);process.exit(1);});
