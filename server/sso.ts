import {Router,type Response} from 'express';
import {ConfidentialClientApplication,PublicClientApplication,CryptoProvider,type Configuration} from '@azure/msal-node';
import {pool,transaction} from './db.js';
import {appUrl,cookieSecure,production,registrationMode} from './config.js';
import {seal,unseal,digest,randomToken} from './security.js';
import {session,publicUser,hashPassword} from './auth.js';

export const sso=Router();

const cryptoProvider=new CryptoProvider();
const SSO_COOKIE='projectflow_msal';
const SSO_SCOPES=['openid','profile','email','User.Read'];

interface MsalSettings{
  clientId:string;
  clientSecret:string;
  tenantId:string;
  authority:string;
  redirectUri:string;
  organizationId:number;
  autoProvision:boolean;
}

function getSettings():MsalSettings{
  const clientId=(process.env.MSAL_CLIENT_ID||process.env.OIDC_CLIENT_ID||'').trim();
  const clientSecret=(process.env.MSAL_CLIENT_SECRET||process.env.OIDC_CLIENT_SECRET||'').trim();
  const tenantId=(process.env.MSAL_TENANT_ID||'common').trim();
  const explicitAuthority=(process.env.MSAL_AUTHORITY||'').trim();
  const legacyIssuer=(process.env.OIDC_ISSUER_URL||'').trim();
  let authority=explicitAuthority;
  if(!authority){
    if(process.env.MSAL_TENANT_ID){
      authority=`https://login.microsoftonline.com/${tenantId}`;
    }else if(legacyIssuer){
      authority=legacyIssuer.replace(/\/v2\.0\/?$/,'').replace(/\/$/,'');
    }else{
      authority=`https://login.microsoftonline.com/${tenantId}`;
    }
  }
  const redirectUri=(process.env.MSAL_REDIRECT_URI||`${appUrl}/api/v1/auth/sso/callback`).trim();
  const organizationId=Number(process.env.MSAL_ORGANIZATION_ID||process.env.OIDC_ORGANIZATION_ID||1);
  const autoProvision=process.env.MSAL_AUTO_PROVISION==='true'||(process.env.MSAL_AUTO_PROVISION!=='false'&&registrationMode==='open');
  return {clientId,clientSecret,tenantId,authority,redirectUri,organizationId,autoProvision};
}

let cachedKey='';
let cachedClient:ConfidentialClientApplication|PublicClientApplication|null=null;

function getMsalClient(settings:MsalSettings){
  if(!settings.clientId){
    throw new Error('Microsoft SSO is not configured yet. Add MSAL_CLIENT_ID, MSAL_TENANT_ID, and MSAL_CLIENT_SECRET to your .env file.');
  }
  if(production&&new URL(settings.authority).protocol!=='https:'){
    throw new Error('MSAL authority URL must use HTTPS in production');
  }
  const key=`${settings.clientId}|${settings.authority}|${settings.clientSecret?'secret':'public'}`;
  if(cachedClient&&cachedKey===key)return cachedClient;
  const config:Configuration={
    auth:{
      clientId:settings.clientId,
      authority:settings.authority,
      ...(settings.clientSecret?{clientSecret:settings.clientSecret}:{}),
    },
  };
  cachedClient=settings.clientSecret?new ConfidentialClientApplication(config):new PublicClientApplication(config);
  cachedKey=key;
  return cachedClient;
}

function clearSsoCookies(res:Response){
  res.clearCookie(SSO_COOKIE,{httpOnly:true,sameSite:'lax',secure:cookieSecure,path:'/api/v1/auth/sso'});
  res.clearCookie('projectflow_oidc',{httpOnly:true,sameSite:'lax',secure:cookieSecure,path:'/api/v1/auth/sso'});
}

function redirectWithError(res:Response,message:string){
  clearSsoCookies(res);
  res.redirect(`${appUrl}/?ssoError=${encodeURIComponent(message)}`);
}

function buildBaseUsername(emailAddress:string,displayName:string){
  const raw=(emailAddress.split('@')[0]||displayName||'user').toLowerCase().replace(/[^a-z0-9_.-]/g,'.').replace(/^[._-]+/,'').replace(/\.{2,}/g,'.');
  const cleaned=raw.length>=3?raw.slice(0,32):(`sso.${raw}user`).slice(0,32);
  return /^[a-z0-9]/.test(cleaned)?cleaned:`u${cleaned}`.slice(0,32);
}

sso.get('/status',(_req,res)=>{
  const settings=getSettings();
  res.json({
    configured:Boolean(settings.clientId),
    provider:'msal',
    tenantId:settings.tenantId,
    callbackUrl:settings.redirectUri,
  });
});

sso.get('/start',async(_req,res)=>{
  try{
    const settings=getSettings();
    const client=getMsalClient(settings);
    const state=cryptoProvider.createNewGuid();
    const nonce=cryptoProvider.createNewGuid();
    const {verifier,challenge}=await cryptoProvider.generatePkceCodes();
    res.cookie(SSO_COOKIE,seal({state,nonce,verifier,created:Date.now()}),{
      httpOnly:true,
      sameSite:'lax',
      secure:cookieSecure,
      path:'/api/v1/auth/sso',
      maxAge:300000,
    });
    const authUrl=await client.getAuthCodeUrl({
      scopes:SSO_SCOPES,
      redirectUri:settings.redirectUri,
      state,
      nonce,
      codeChallenge:challenge,
      codeChallengeMethod:'S256',
      prompt:'select_account',
    });
    res.redirect(authUrl);
  }catch(err){
    redirectWithError(res,err instanceof Error?err.message:'Could not initiate Microsoft SSO sign-in');
  }
});

sso.get('/callback',async(req,res)=>{
  try{
    if(req.query.error){
      const desc=String(req.query.error_description||req.query.error||'Microsoft sign-in was cancelled or denied');
      redirectWithError(res,desc);
      return;
    }
    const rawCookie=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(SSO_COOKIE+'='))?.slice(SSO_COOKIE.length+1);
    if(!rawCookie){
      redirectWithError(res,'Microsoft SSO session expired. Please try Sign in with SSO again.');
      return;
    }
    let pending:{state:string;nonce:string;verifier:string;created:number};
    try{
      pending=unseal(decodeURIComponent(rawCookie));
    }catch{
      redirectWithError(res,'Invalid Microsoft SSO session. Please try again.');
      return;
    }
    if(!pending||Date.now()-pending.created>300000){
      redirectWithError(res,'Microsoft SSO session expired. Please try again.');
      return;
    }
    if(String(req.query.state||'')!==pending.state){
      redirectWithError(res,'Microsoft SSO state mismatch. Please try again.');
      return;
    }
    const code=typeof req.query.code==='string'?req.query.code:'';
    if(!code){
      redirectWithError(res,'Microsoft SSO callback did not include an authorization code.');
      return;
    }

    const settings=getSettings();
    const client=getMsalClient(settings);
    const tokenResponse=await client.acquireTokenByCode({
      code,
      scopes:SSO_SCOPES,
      redirectUri:settings.redirectUri,
      codeVerifier:pending.verifier,
      nonce:pending.nonce,
    });

    const claims=(tokenResponse.idTokenClaims||{}) as Record<string,unknown>;
    if(claims.email_verified===false){
      redirectWithError(res,'Microsoft SSO requires a verified email address.');
      return;
    }
    const rawEmail=claims.email||claims.preferred_username||claims.upn||tokenResponse.account?.username;
    if(!rawEmail||typeof rawEmail!=='string'||!rawEmail.includes('@')){
      redirectWithError(res,'Microsoft account did not return an email address.');
      return;
    }

    const verifiedEmail=rawEmail.trim().toLowerCase();
    const subject=String(claims.oid||claims.sub||tokenResponse.uniqueId||tokenResponse.account?.homeAccountId||'');
    if(!subject){
      redirectWithError(res,'Microsoft account did not return a unique user identifier.');
      return;
    }
    const identityIssuer=String(claims.iss||settings.authority);
    const displayName=String(claims.name||tokenResponse.account?.name||verifiedEmail.split('@')[0]).trim().slice(0,80)||'SSO User';
    const tempPasswordHash=await hashPassword(randomToken());

    const user=await transaction(async c=>{
      await c.query('SELECT pg_advisory_xact_lock(728153)');
      if((await c.query('SELECT value FROM app_metadata WHERE key=$1',['msal:'+digest(pending.state)])).rowCount){
        throw new Error('Microsoft SSO callback was already used. Please sign in again.');
      }
      await c.query('INSERT INTO app_metadata(key,value) VALUES($1,$2)',['msal:'+digest(pending.state),String(Date.now())]);

      const linked=(await c.query(
        'SELECT u.*, o.name AS organization_name FROM external_identities e JOIN auth_users u ON u.id=e.user_id JOIN organizations o ON o.id=u.organization_id WHERE e.issuer=$1 AND e.subject=$2',
        [identityIssuer,subject],
      )).rows[0];

      let row=linked||(await c.query(
        'SELECT u.*, o.name AS organization_name FROM auth_users u JOIN organizations o ON o.id=u.organization_id WHERE lower(u.email)=$1 AND u.active AND u.organization_id=$2',
        [verifiedEmail,settings.organizationId],
      )).rows[0];

      if(!row&&settings.autoProvision){
        await c.query('SELECT pg_advisory_xact_lock(728147)');
        const seats=(await c.query('SELECT seat_limit FROM organization_plans WHERE organization_id=$1 FOR UPDATE',[settings.organizationId])).rows[0];
        if(seats&&Number((await c.query('SELECT count(*) FROM auth_users WHERE organization_id=$1 AND active',[settings.organizationId])).rows[0].count)>=seats.seat_limit){
          throw new Error('Organization seat limit reached. Contact your workspace administrator.');
        }
        const baseUsername=buildBaseUsername(verifiedEmail,displayName);
        let candidate=baseUsername;
        for(let i=1;i<=50;i++){
          const exists=await c.query('SELECT 1 FROM auth_users WHERE username=$1',[candidate]);
          if(!exists.rowCount)break;
          candidate=`${baseUsername.slice(0,35)}-${i}`;
        }
        const memberId=Number((await c.query('SELECT COALESCE(max(id),-1)+1 AS id FROM members')).rows[0].id);
        const initials=displayName.split(/\s+/).filter(Boolean).slice(0,2).map(s=>s[0]).join('').toUpperCase()||'SS';
        await c.query(
          "INSERT INTO members(id,name,initials,color,role,organization_id,status,resource_type) VALUES($1,$2,$3,'lavender','Team member',$4,'Available','Internal')",
          [memberId,displayName,initials,settings.organizationId],
        );
        const inserted=(await c.query(
          "INSERT INTO auth_users(username,display_name,password_hash,member_id,email,email_verified,must_change_password,role,organization_id) VALUES($1,$2,$3,$4,$5,true,false,'member',$6) RETURNING *",
          [candidate,displayName,tempPasswordHash,memberId,verifiedEmail,settings.organizationId],
        )).rows[0];
        const orgRow=(await c.query('SELECT name FROM organizations WHERE id=$1',[settings.organizationId])).rows[0];
        row={...inserted,organization_name:orgRow?.name||'My organization'};
      }

      if(!row||!row.active){
        throw new Error('Your Microsoft account must be invited or have a matching workspace email before SSO is available.');
      }

      if(!linked){
        await c.query(
          'INSERT INTO external_identities(issuer,subject,user_id) VALUES($1,$2,$3) ON CONFLICT (issuer,subject) DO NOTHING',
          [identityIssuer,subject,row.id],
        );
        if(!row.email_verified){
          await c.query('UPDATE auth_users SET email_verified=true WHERE id=$1',[row.id]);
          row.email_verified=true;
        }
      }

      return publicUser(row);
    });

    if(user.mfaEnabled){
      const challenge=randomToken();
      await pool.query("INSERT INTO account_tokens(token_hash,user_id,kind,expires_at) VALUES($1,$2,'mfa',now()+interval '5 minutes')",[digest(challenge),user.id]);
      clearSsoCookies(res);
      res.redirect(`${appUrl}/?mfa=${challenge}`);
      return;
    }

    await session(req,res,user);
    clearSsoCookies(res);
    res.redirect(appUrl);
  }catch(err){
    redirectWithError(res,err instanceof Error?err.message:'Microsoft SSO sign-in failed');
  }
});
