// The real 50-order regression dataset (OrderID, Date, Product, Category, Quantity, UnitPrice,
// DiscountPct, Revenue, Cost, Profit, Region, City, CustomerSegment, SalesChannel,
// MarketingSource, OrderStatus) used to validate Vizora's analysis pipeline end to end. Field
// types are detected the same way the real app does (via detectDataType), not hardcoded, so this
// fixture also catches regressions in type detection itself.
import { detectDataType } from "../../src/taskpane/utils/detectDataType";
import type { SelectedDataset } from "../../src/shared/analysis/analysisPlan";
import type { DataProfile, DataType } from "../../src/taskpane/types/dataProfile";

export const salesHeaders = ["OrderID", "Date", "Product", "Category", "Quantity", "UnitPrice", "DiscountPct", "Revenue", "Cost", "Profit", "Region", "City", "CustomerSegment", "SalesChannel", "MarketingSource", "OrderStatus"];

const rawRows = `ORD1001\t05/01/26\tWireless Mouse\tElectronics\t3\t899\t5\t2562.15\t1290\t1272.15\tNorth\tDelhi\tConsumer\tWebsite\tOrganic\tDelivered
ORD1002\t06/01/26\tMechanical Keyboard\tElectronics\t2\t3499\t10\t6298.2\t3800\t2498.2\tSouth\tBengaluru\tSmall Business\tMobile App\tPaid Search\tDelivered
ORD1003\t08/01/26\tErgonomic Chair\tOffice Supplies\t1\t12499\t8\t11499.08\t7600\t3899.08\tWest\tMumbai\tEnterprise\tWebsite\tReferral\tDelivered
ORD1004\t10/01/26\tUSB-C Hub\tElectronics\t4\t2299\t5\t8736.2\t4480\t4256.2\tEast\tKolkata\tConsumer\tMarketplace\tPaid Social\tDelivered
ORD1005\t12/01/26\tInsulated Bottle\tHome & Lifestyle\t5\t799\t0\t3995\t1500\t2495\tNorth\tJaipur\tConsumer\tMobile App\tOrganic\tDelivered
ORD1006\t15/01/26\t27-inch Monitor\tElectronics\t2\t15999\t12\t28158.24\t21600\t6558.24\tSouth\tHyderabad\tMid-Market\tWebsite\tEmail\tDelivered
ORD1007\t18/01/26\tLaptop Backpack\tAccessories\t3\t2499\t5\t7122.15\t3360\t3762.15\tWest\tPune\tSmall Business\tMarketplace\tInfluencer\tDelivered
ORD1008\t21/01/26\tCoffee Maker\tHome & Lifestyle\t2\t5499\t10\t9898.2\t6200\t3698.2\tCentral\tIndore\tConsumer\tMobile App\tPaid Search\tReturned
ORD1009\t23/01/26\tPortable SSD 1TB\tElectronics\t1\t6499\t0\t6499\t4100\t2399\tNorth\tChandigarh\tEnterprise\tWebsite\tDirect\tDelivered
ORD1010\t25/01/26\tDesk Lamp\tOffice Supplies\t4\t1599\t5\t6076.2\t2880\t3196.2\tEast\tBhubaneswar\tConsumer\tRetail Partner\tOrganic\tDelivered
ORD1011\t02/02/26\tNoise-Cancelling Headphones\tElectronics\t2\t7999\t15\t13598.3\t9100\t4498.3\tSouth\tChennai\tMid-Market\tWebsite\tPaid Social\tDelivered
ORD1012\t04/02/26\tStanding Desk\tOffice Supplies\t1\t21999\t10\t19799.1\t14200\t5599.1\tWest\tAhmedabad\tEnterprise\tWebsite\tReferral\tDelivered
ORD1013\t06/02/26\tPhone Stand\tAccessories\t8\t499\t0\t3992\t1120\t2872\tNorth\tDelhi\tConsumer\tMobile App\tOrganic\tDelivered
ORD1014\t09/02/26\tAir Purifier\tHome & Lifestyle\t2\t11999\t8\t22078.16\t14600\t7478.16\tCentral\tBhopal\tSmall Business\tMarketplace\tEmail\tDelivered
ORD1015\t11/02/26\tWebcam\tElectronics\t3\t2999\t5\t8547.15\t4650\t3897.15\tEast\tGuwahati\tConsumer\tWebsite\tPaid Search\tCancelled
ORD1016\t14/02/26\tWireless Charger\tAccessories\t4\t1799\t10\t6476.4\t3320\t3156.4\tSouth\tBengaluru\tConsumer\tMobile App\tInfluencer\tDelivered
ORD1017\t17/02/26\tWhiteboard\tOffice Supplies\t2\t2299\t0\t4598\t2160\t2438\tNorth\tLucknow\tSmall Business\tRetail Partner\tDirect\tDelivered
ORD1018\t20/02/26\tPower Bank 20000mAh\tAccessories\t5\t2199\t12\t9675.6\t6250\t3425.6\tWest\tSurat\tConsumer\tMarketplace\tPaid Social\tDelivered
ORD1019\t22/02/26\tYoga Mat\tHome & Lifestyle\t6\t1199\t5\t6834.3\t2820\t4014.3\tCentral\tNagpur\tConsumer\tMobile App\tOrganic\tDelivered
ORD1020\t25/02/26\tMechanical Keyboard\tElectronics\t3\t3499\t20\t8397.6\t5700\t2697.6\tEast\tPatna\tEnterprise\tWebsite\tPaid Search\tDelivered
ORD1021\t01/03/26\t27-inch Monitor\tElectronics\t3\t15999\t5\t45597.15\t32400\t13197.15\tNorth\tDelhi\tEnterprise\tWebsite\tReferral\tDelivered
ORD1022\t03/03/26\tNotebook Pack\tOffice Supplies\t10\t299\t0\t2990\t1100\t1890\tSouth\tKochi\tConsumer\tMobile App\tOrganic\tDelivered
ORD1023\t05/03/26\tSmart Plug\tHome & Lifestyle\t7\t999\t10\t6293.7\t2730\t3563.7\tWest\tMumbai\tSmall Business\tMarketplace\tEmail\tDelivered
ORD1024\t08/03/26\tLaptop Sleeve\tAccessories\t4\t1299\t5\t4936.2\t2080\t2856.2\tEast\tKolkata\tConsumer\tWebsite\tPaid Social\tDelivered
ORD1025\t10/03/26\tErgonomic Chair\tOffice Supplies\t2\t12499\t15\t21248.3\t15200\t6048.3\tCentral\tIndore\tMid-Market\tWebsite\tPaid Search\tReturned
ORD1026\t12/03/26\tBluetooth Speaker\tElectronics\t5\t2499\t8\t11495.4\t6500\t4995.4\tNorth\tJaipur\tConsumer\tMobile App\tInfluencer\tDelivered
ORD1027\t15/03/26\tLED Strip Lights\tHome & Lifestyle\t8\t1299\t12\t9144.96\t4160\t4984.96\tSouth\tHyderabad\tConsumer\tMarketplace\tOrganic\tDelivered
ORD1028\t18/03/26\tPen Set\tOffice Supplies\t20\t199\t0\t3980\t1100\t2880\tWest\tPune\tSmall Business\tRetail Partner\tDirect\tDelivered
ORD1029\t21/03/26\tPortable SSD 1TB\tElectronics\t4\t6499\t10\t23396.4\t16400\t6996.4\tEast\tRanchi\tEnterprise\tWebsite\tEmail\tDelivered
ORD1030\t25/03/26\tCoffee Maker\tHome & Lifestyle\t3\t5499\t5\t15672.15\t9300\t6372.15\tCentral\tBhopal\tConsumer\tMobile App\tPaid Social\tDelivered
ORD1031\t02/04/26\tWireless Mouse\tElectronics\t10\t899\t10\t8091\t4300\t3791\tNorth\tDehradun\tSmall Business\tWebsite\tOrganic\tDelivered
ORD1032\t04/04/26\tStanding Desk\tOffice Supplies\t2\t21999\t5\t41798.1\t28400\t13398.1\tSouth\tBengaluru\tEnterprise\tWebsite\tReferral\tDelivered
ORD1033\t06/04/26\tAir Purifier\tHome & Lifestyle\t1\t11999\t0\t11999\t7300\t4699\tWest\tAhmedabad\tConsumer\tMarketplace\tPaid Search\tDelivered
ORD1034\t08/04/26\tWireless Charger\tAccessories\t6\t1799\t15\t9174.9\t4980\t4194.9\tEast\tKolkata\tConsumer\tMobile App\tInfluencer\tDelivered
ORD1035\t11/04/26\t27-inch Monitor\tElectronics\t1\t15999\t95\t799.95\t10800\t-10000.05\tNorth\tDelhi\tEnterprise\tWebsite\tPaid Social\tDelivered
ORD1036\t13/04/26\tInsulated Bottle\tHome & Lifestyle\t10\t799\t5\t7590.5\t3000\t4590.5\tCentral\tRaipur\tConsumer\tMobile App\tOrganic\tDelivered
ORD1037\t16/04/26\tWebcam\tElectronics\t-2\t2999\t0\t-5998\t-3100\t-2898\tSouth\tChennai\tSmall Business\tMarketplace\tDirect\tDelivered
ORD1038\t19/04/26\tLaptop Backpack\tAccessories\t5\t2499\t10\t11245.5\t5600\t5645.5\tWest\tGoa\tConsumer\tWebsite\tEmail\tDelivered
ORD1039\t22/04/26\tDesk Lamp\tOffice Supplies\t3\t1599\t5\t4557.15\t2160\t2397.15\tEast\tBhubaneswar\tConsumer\tRetail Partner\tOrganic\tDelivered
ORD1040\t25/04/26\tNoise-Cancelling Headphones\tElectronics\t4\t7999\t12\t28156.48\t18200\t9956.48\tCentral\tJabalpur\tMid-Market\tWebsite\tPaid Search\tDelivered
ORD1041\t02/05/26\tMechanical Keyboard\tElectronics\t5\t3499\t10\t15745.5\t9500\t6245.5\tNorth\tDelhi\tEnterprise\tWebsite\tReferral\tDelivered
ORD1042\t05/05/26\tPower Bank 20000mAh\tAccessories\t8\t2199\t5\t16712.4\t10000\t6712.4\tSouth\tCoimbatore\tConsumer\tMobile App\tOrganic\tDelivered
ORD1043\t08/05/26\tWhiteboard\tOffice Supplies\t3\t2299\t8\t6345.24\t3240\t3105.24\tWest\tSurat\tSmall Business\tMarketplace\tEmail\tDelivered
ORD1044\t11/05/26\tUSB-C Hub\tElectronics\t6\t2299\t15\t11724.9\t6720\t5004.9\tEast\tPatna\tConsumer\tWebsite\tPaid Social\tDelivered
ORD1045\t14/05/26\tYoga Mat\tHome & Lifestyle\t10\t1199\t10\t10791\t4700\t6091\tCentral\tNagpur\tConsumer\tMobile App\tInfluencer\tDelivered
ORD1046\t17/05/26\tPortable SSD 1TB\tElectronics\t2\t6499\t5\t12348.1\t8200\t4148.1\tNorth\tChandigarh\tEnterprise\tWebsite\tDirect\tDelivered
ORD1047\t20/05/26\tSmart Plug\tHome & Lifestyle\t12\t999\t0\t11988\t4680\t7308\tSouth\tHyderabad\tSmall Business\tMarketplace\tOrganic\tDelivered
ORD1048\t23/05/26\tErgonomic Chair\tOffice Supplies\t1\t12499\t10\t11249.1\t7600\t3649.1\tWest\tMumbai\tMid-Market\tWebsite\tPaid Search\tDelivered
ORD1049\t26/05/26\tBluetooth Speaker\tElectronics\t7\t2499\t8\t16093.56\t9100\t6993.56\tEast\tGuwahati\tConsumer\tMobile App\tEmail\tDelivered
ORD1050\t29/05/26\tLED Strip Lights\tHome & Lifestyle\t9\t1299\t5\t11106.45\t4680\t6426.45\tCentral\tIndore\tConsumer\tMarketplace\tOrganic\tDelivered`;

export const salesRows: (string | number)[][] = rawRows.split("\n").map((line) => {
  const cells = line.split("\t");
  return cells.map((cell, index) => {
    // OrderID, Date, Product, Category are text; Region..OrderStatus (index 10-15) are text too.
    if (index <= 3 || index >= 10) {
      return cell;
    }

    const num = Number(cell);
    return Number.isFinite(num) ? num : cell;
  });
});

export const salesDataset: SelectedDataset = {
  worksheetName: "Sheet1",
  rangeAddress: `A1:P${salesRows.length + 1}`,
  values: [salesHeaders, ...salesRows],
  text: [salesHeaders, ...salesRows].map((row) => row.map((cell) => String(cell))),
  rowCount: salesRows.length + 1,
  columnCount: salesHeaders.length
};

export const salesFieldTypes: Record<string, DataType> = {};
salesHeaders.forEach((name, columnIndex) => {
  salesFieldTypes[name] = detectDataType(salesRows.map((row) => row[columnIndex]));
});

export const salesDataProfile: DataProfile = {
  worksheetName: salesDataset.worksheetName,
  rangeAddress: salesDataset.rangeAddress,
  rowCount: salesDataset.rowCount,
  columnCount: salesDataset.columnCount,
  columns: salesHeaders.map((name) => ({ name, type: salesFieldTypes[name] }))
};
