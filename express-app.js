const express = require('express');
const cors  = require('cors');
const connection = require('./database');
const { v4: uuidv4 } = require('uuid');
const referenceTable = require('./referenceTable');
const redisClient = require("./redisClient");
const rateLimit = require("express-rate-limit");

const limiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 min
  max: 13 // limit each IP
});

module.exports = async (app, database) => {

    //middlewares
    app.use(limiter);
    app.use(express.json({ limit: '1mb'}));
    app.use(express.urlencoded({ extended: true, limit: '1mb'}));
    app.use(cors({origin: "*"}));
    app.use(express.static(__dirname + '/public'))

    // APIs
    app.get('/shortify/:hashValue', async(req, res) => {
        const shortUrl = 'http://localhost:8000/shortify/' + req.params.hashValue;

        connection.query(
          'UPDATE Container SET click_count = click_count + 1 WHERE shortUrl=?',
          [shortUrl]
        );

        // 1. Check cache
        const cachedUrl = await redisClient.get(req.params.hashValue);

        if (cachedUrl) {
            console.log("Cache hit");
            res.status(200).json({  //what happens if you use the 301 or 302 statuscode (and proper response according to these)? or a redirection html response?
                    "success": true,
                    "ogUrl": cachedUrl
                })

            // return; //res.redirect(cachedUrl);
        } else {

            // find the ogUrl corresponding to this short url in our database
            connection.query('SELECT * FROM Container WHERE shortUrl=?', [shortUrl], async(err, rows) => {
                if(err) console.log(err);
                else{
                    const ogUrl = rows[0].longUrl;  //what happens if short url didn't exist?
                    res.status(200).json({
                        "success": true,
                        "ogUrl": ogUrl
                    })
                    await redisClient.set(req.params.hashValue, ogUrl, { EX: 3600 });
                    // res.redirect(ogUrl);
                }
            })
        }

        // await redisClient.set(code, longUrl, { EX: 3600 });

        // res.redirect(longUrl);
    })

    app.post('/shortify/postUrl', (req, res) => {
        const ogUrl = req.body.url;

        // check if a short url corresponsing to this URL exists already
        connection.query(`SELECT * FROM Container WHERE longUrl=?`, [ogUrl], (err, rows)  => {  //sql injection possible?
            if(err){
                console.log(err);
            }else{
                if(rows.length === 0){
                    // means that the given url is not present in the database
                    
                    // generate the short-url for this input url

                    // Step-1: Generate a unique ID for the new URL entry
                    const uuid = uuidv4();
                    var numericID = 1;
                    for(let i=0; i<uuid.length; i++){
                        let ch = uuid[i];
                        let val = ch.charCodeAt(0);
                        if(val >= 48 && val <= 57){
                            numericID += (val - 48);
                        }else if(val >= 65 && val <= 90){
                            numericID += (val - 65 + 11);
                        }else if(val >= 97 && val <= 122){
                            numericID += (val - 97 + 73);
                        }
                    }
                    const salt = Math.ceil(Math.random()*100)*23*7;
                    numericID = numericID * salt;

                    // Step - 2: Base 62 conversion
                    var genHashVal ="";
                    let dummyId = numericID;

                    while(dummyId > 0){
                        const rem = dummyId % 62;
                        genHashVal += referenceTable[rem];
                        dummyId = Math.floor(dummyId/62);
                    }
                    // we have generated the short hashValue
                    const hashValue = genHashVal;    //this short url generation is completely independent of the longUrl (depends primarily on uuid), what are the advantages and disadvantages of this?

                    // Step-3: Generate your own short url from this hashed value
                    var shortUrl = "http://localhost:8000/shortify/" + hashValue;

                    // Step-4: Save this shortUrl with the ogUrl in the db
                    connection.query("INSERT INTO Container (longUrl, shortUrl) VALUES (?)", [[ogUrl, shortUrl]], (err, rows) => {
                        if(err){console.log(err)}
                        else{console.log(rows)}
                    })

                    res.status(200).json({
                        "message": "Inserted the new URL",
                        "shortUrl": shortUrl,
                        "longUrl": ogUrl
                    })
                }else{
                    res.status(200).json({
                        "message": "URL already shortified!",
                        "shortUrl": rows[0].shortUrl,    //any expiry on the short url? If yes how to handle? If not what are the possible issues?
                        "longUrl": ogUrl
                    })
                }
            }
        })
    })
}
