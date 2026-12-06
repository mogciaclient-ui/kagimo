export function passkeyErrorMessage(error:unknown):string|null {
 if(!(error instanceof Error))return null;
 const typed=error as Error & {code?:string;cause?:{name?:string}};
 if(typed.code==='ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED'||error.name==='InvalidStateError')return 'この鍵はすでに登録されています 登録済みの鍵でログインしてください';
 if(typed.code==='ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT')return 'この認証方法では本人確認を完了できません 端末の画面ロックを設定するか、PIN・生体認証に対応した別の鍵をお使いください';
 if(typed.code==='ERROR_AUTHENTICATOR_MISSING_DISCOVERABLE_CREDENTIAL_SUPPORT')return 'この鍵はパスキーの保存に対応していません 対応する端末、またはパスキーを保存できるFIDO2キーをお使いください';
 if(typed.code==='ERROR_CEREMONY_ABORTED'||error.name==='AbortError')return '本人確認が中断されました もう一度お試しください';
 if(error.name==='NotAllowedError'||typed.cause?.name==='NotAllowedError')return '本人確認を完了できませんでした キャンセル・時間切れ・鍵が見つからない場合や、端末の設定により起こります 登録済みの鍵と画面ロックの設定を確認して、もう一度お試しください';
 if(error.name==='NotSupportedError'||typed.code==='ERROR_AUTHENTICATOR_NO_SUPPORTED_PUBKEYCREDPARAMS_ALG')return 'このブラウザまたは鍵では、このパスキーを利用できません Safari・Chromeを更新するか、会社で許可された別の端末・セキュリティキーをお試しください';
 if(error.name==='SecurityError'||typed.code==='ERROR_INVALID_RP_ID'||typed.code==='ERROR_INVALID_DOMAIN')return 'このページではパスキーの本人確認を開始できません 正規のkagimo.appをブラウザで直接開いてください 解決しない場合は管理者にお問い合わせください';
 return null;
}
