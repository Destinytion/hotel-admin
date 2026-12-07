/*
  Rooms on a bill are typed by hand for now: the room, the hotel and
  everything else are written as the person wants them on the bill, and the
  bill form does not look at Inventory. Set INVENTORY_IN_BILLS=1 (in the
  server's settings) to offer rooms from Inventory on bills again. The test
  suites that cover inventory switch it on.
*/
export const inventoryInBills = () => process.env.INVENTORY_IN_BILLS === "1";

/*
  Inventory is hidden for now, with everything that depends on it: the
  Inventory screen, Payments to hotels, the "To pay hotels" card on Home, the
  Inventory tab in Reports, and rooms in Import. They are left out of the menus
  and the search. Nothing is deleted; set INVENTORY_SCREEN=1 to show them again.
*/
export const inventoryScreen = () => process.env.INVENTORY_SCREEN === "1";
