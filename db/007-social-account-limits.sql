-- Additive catalog entries. Existing contracts retain their legacy total limit until edited.
INSERT INTO entitlement_definitions(product_id,key,label,unit,sort_order) VALUES
 ('signal','instagram_accounts','Instagramの接続数','個',11),
 ('signal','facebook_accounts','Facebookの接続数','個',12),
 ('signal','tiktok_accounts','TikTokの接続数','個',13)
ON CONFLICT(product_id,key) DO NOTHING;
