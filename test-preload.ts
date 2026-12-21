// bun test の preload。日付の表示を確かめるテストを、どの環境でも日本時間で動かす
process.env.TZ = "Asia/Tokyo"
