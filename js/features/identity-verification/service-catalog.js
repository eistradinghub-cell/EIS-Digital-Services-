const freezeCatalog = (services) => Object.freeze(
  services.map((service) => Object.freeze({ ...service }))
);

/**
 * Customer-facing identity verification form definitions.
 *
 * Stable Supabase service IDs are the primary key. Names are retained as
 * display/provider-contract labels, not as the service lookup key.
 * Provider routing and wallet settlement remain server-side.
 */
const catalogs = Object.freeze({
  nin: freezeCatalog([
    { catalogId:"3c351550-a268-4b52-9d35-bfc681cf8cd9", name:"Premium NIN Slip (S703)", description:"Receive your original PDF slip after successful verification.", handler:"extended", inputField:"nin", label:"NIN number", maxLength:11, pattern:"^\\d{11}$", mode:"numeric" },
    { catalogId:"195fa9f1-3e67-4f8c-875d-26087723e9b3", name:"Regular NIN Slip (S701)", description:"Receive your original PDF slip after successful verification.", handler:"extended", inputField:"nin", label:"NIN number", maxLength:11, pattern:"^\\d{11}$", mode:"numeric" },
    { catalogId:"12abf8e3-c7c7-4793-a628-1e5072bb4218", name:"Standard NIN Slip (S702)", description:"Receive your original PDF slip after successful verification.", handler:"extended", inputField:"nin", label:"NIN number", maxLength:11, pattern:"^\\d{11}$", mode:"numeric" },
    { catalogId:"44b772c9-8d98-445b-a04f-1fc2608570db", name:"NIN Retrieval", description:"Find NIN using your 11-digit registered phone number.", handler:"extended", inputField:"phone_number", label:"Registered phone number", maxLength:11, pattern:"^\\d{11}$", mode:"tel" },
    { catalogId:"66b96fa6-b12f-4f83-a996-2ab24c0322e6", name:"VNIN Slip (S704)", description:"Verify your VNIN and download your completed PDF slip.", handler:"extended", inputField:"nin", label:"VNIN number", maxLength:20, pattern:"^[A-Za-z0-9]{16,20}$", mode:"text" },
    { catalogId:"203fa5cb-e2cb-48c6-ac98-3f54f660d77e", name:"NIN IPE Clearance", description:"Request IPE clearance using tracking ID.", handler:"extended", inputField:"tracking_id", label:"NIMC Enrolment Tracking ID", maxLength:40, pattern:"^[A-Za-z0-9]{8,40}$", mode:"text" },
    { catalogId:"4af0ea4d-8832-401f-8ce5-892207e4c54f", name:"NIN Personalisation", description:"Complete NIN personalisation and receive your PDF when it is ready.", handler:"extended", inputField:"tracking_id", label:"NIMC Enrolment Tracking ID", maxLength:40, pattern:"^[A-Za-z0-9]{8,40}$", mode:"text" }
  ]),
  bvn: freezeCatalog([
    { catalogId:"9eab09bd-d4ac-4021-897d-9b32891fba9b", name:"BVN Retrieval", description:"Find BVN using registered phone number.", handler:"extended", inputField:"phone_number", label:"Registered phone number", maxLength:11, pattern:"^\\d{10,11}$", mode:"tel" },
    { catalogId:"103d8f3f-c7f3-46a4-b6c9-605f230d497f", name:"BVN Plastic ID (S705)", description:"Verify your BVN and download your completed PDF slip.", handler:"extended", inputField:"bvn", label:"BVN number", maxLength:11, pattern:"^\\d{11}$", mode:"numeric" },
    { catalogId:"6af8f90d-b8aa-4129-ba31-b55bcf7b1fa0", name:"BVN Standard Slip (S706)", description:"Verify your BVN and download your completed PDF slip.", handler:"extended", inputField:"bvn", label:"BVN number", maxLength:11, pattern:"^\\d{11}$", mode:"numeric" },
    { catalogId:"fc48016f-acdd-416f-929b-17159355b1f7", name:"BVN Premium Slip (S707)", description:"Verify your BVN and download your completed PDF slip.", handler:"extended", inputField:"bvn", label:"BVN number", maxLength:11, pattern:"^\\d{11}$", mode:"numeric" },
    { catalogId:"f63a3ca3-0bed-4cf9-8fd3-e3486ec91655", name:"BVN VIP Slip (S708)", description:"Verify your BVN and download your completed PDF slip.", handler:"extended", inputField:"bvn", label:"BVN number", maxLength:11, pattern:"^\\d{11}$", mode:"numeric" }
  ]),
  cac: freezeCatalog([
    { catalogId:"c014a6f2-3612-40fd-86eb-b0ddf6dfe6c9", name:"CAC Corporate Verification", description:"Check a company or business name with CAC.", handler:"extended", inputField:"cac_number", label:"CAC Registration Number or TIN", maxLength:20, pattern:"^(?:[A-Za-z]{2,3}[0-9]{5,12}|[0-9]{5,12})$", mode:"text" }
  ]),
  tin: freezeCatalog([
    { catalogId:"aa06c2fd-eb8b-4b4a-81e3-4d8de8c90653", name:"TIN Individual Verification", description:"Verify an individual TIN.", handler:"extended", inputField:"tin", label:"Individual 10-digit Tax Identification Number (TIN)", maxLength:10, pattern:"^\\d{10}$", mode:"numeric" },
    { catalogId:"43c54975-3287-46a6-923b-8bd6813a946b", name:"TIN Corporate Verification", description:"Verify a company TIN.", handler:"extended", inputField:"tin", label:"Corporate 10-digit Tax Identification Number (TIN)", maxLength:10, pattern:"^\\d{10}$", mode:"numeric" }
  ])
});

export function getIdentityVerificationCatalog(type = "nin") {
  return catalogs[type] || catalogs.nin;
}
